const axios = require('axios');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Order = require('../models/orderModel');
const PaymentIntent = require('../models/paymentIntentModel');
const Product = require('../models/productModel');
const { PICKUP_ADDRESS, getDeliveryFee } = require('../services/deliverySettingsService');
const { sendOrderConfirmationEmail } = require('../services/emailService');

const flutterwaveSecretKey = () => process.env.FLUTTERWAVE_SECRET_KEY || process.env.FLUTTER_TEST;
const flutterwaveSecretHash = () => process.env.FLUTTERWAVE_SECRET_HASH || process.env.FLUTTER_TEST;
const flutterwaveHeaders = () => ({
  Authorization: `Bearer ${flutterwaveSecretKey()}`,
  'Content-Type': 'application/json',
});
const normalizePaymentReference = (reference) => String(reference || '').trim();

const validDeliveryAddress = (address = {}) => (
  address && typeof address === 'object' &&
  typeof address.line1 === 'string' && address.line1.trim().length >= 5 &&
  typeof address.state === 'string' && address.state.trim() &&
  typeof address.lga === 'string' && address.lga.trim()
);

const buildOrderItems = async (items) => {
  if (!Array.isArray(items) || !items.length) throw new Error('At least one cart item is required');
  if (items.some((item) => !mongoose.Types.ObjectId.isValid(item.product) || !Number.isInteger(item.quantity) || item.quantity < 1)) {
    throw new Error('Each cart item must have a valid product and a positive whole-number quantity');
  }

  const products = await Product.find({ _id: { $in: items.map((item) => item.product) } }).lean();
  if (products.length !== new Set(items.map((item) => String(item.product))).size) throw new Error('One or more products no longer exist');

  const byId = new Map(products.map((product) => [String(product._id), product]));
  for (const item of items) {
    const product = byId.get(String(item.product));
    if (item.quantity > Number(product.stock || 0)) throw new Error(`Insufficient stock for ${product.title}`);
  }

  return items.map((item) => {
    const product = byId.get(String(item.product));
    return {
      product: product._id,
      name: product.title,
      image: product.images?.[0]?.url || '',
      price: Number(product.discountPrice) > 0 ? Number(product.discountPrice) : Number(product.price),
      quantity: item.quantity,
      color: typeof item.color === 'string' ? item.color.trim() : '',
    };
  });
};

const createPaidOrder = async (transaction) => {
  const paymentReference = normalizePaymentReference(transaction.reference);
  if (!paymentReference) throw new Error('Payment reference is missing');
  const existingOrder = await Order.findOne({ reference: paymentReference });
  if (existingOrder) return existingOrder;

  const metadata = transaction.metadata || {};
  const items = metadata.items;
  const fulfillmentType = metadata.fulfillmentType || 'delivery';
  const address = metadata.address;
  const deliveryFee = Number(metadata.deliveryFee);
  const subtotal = Number(metadata.subtotal);

  if (!['delivery', 'pickup'].includes(fulfillmentType) ||
      (fulfillmentType === 'delivery' && !validDeliveryAddress(address)) ||
      (fulfillmentType === 'pickup' && (deliveryFee !== 0 || address?.line1 !== PICKUP_ADDRESS)) ||
      !Array.isArray(items) || !Number.isFinite(deliveryFee) || !Number.isFinite(subtotal)) {
    throw new Error('Payment metadata is incomplete');
  }

  const expectedAmount = Math.round((subtotal + deliveryFee) * 100);
  if (transaction.amount !== expectedAmount) throw new Error('Payment amount does not match the order total');

  // Create first so concurrent callback and webhook requests cannot both deduct stock.
  let order;
  try {
    order = await Order.create({
      user: metadata.userId || null,
      items,
      fulfillmentType,
      deliveryFee,
      address,
      amountPaid: transaction.amount / 100,
      reference: paymentReference,
      status: 'pending',
      paymentStatus: 'paid',
      customerName: metadata.customerName,
      customerEmail: metadata.customerEmail,
      customerPhone: metadata.customerPhone,
      shippingAddress: address.line1,
      subtotal,
      shipping: deliveryFee,
      total: transaction.amount / 100,
    });
  } catch (error) {
    if (error?.code === 11000) return Order.findOne({ reference: paymentReference });
    throw error;
  }

  try {
    await deductStock(items);
  } catch (error) {
    await Order.deleteOne({ _id: order._id });
    throw error;
  }

  if (order.customerEmail && order.customerName) {
    Promise.resolve()
      .then(() => sendOrderConfirmationEmail({
        to: order.customerEmail,
        name: order.customerName,
        order: order.toObject ? order.toObject() : order,
      }))
      .catch((err) => console.error('Order confirmation email error:', err));
  }

  return order;
}

const deductStock = async (items) => {
  if (!Array.isArray(items) || !items.length) return;
  const quantities = new Map();
  for (const item of items) {
    if (item?.product && Number.isInteger(item.quantity) && item.quantity > 0) {
      const productId = String(item.product);
      quantities.set(productId, (quantities.get(productId) || 0) + item.quantity);
    }
  }

  const applied = [];
  try {
    for (const [productId, quantity] of quantities) {
      const updated = await Product.findOneAndUpdate(
        { _id: productId, stock: { $gte: quantity } },
        { $inc: { stock: -quantity, sold: quantity } },
        { returnDocument: 'after' }
      );
      if (!updated) throw new Error('One or more products no longer have enough stock');
      applied.push({ productId, quantity });
    }
  } catch (error) {
    for (const { productId, quantity } of applied) {
      await Product.updateOne({ _id: productId }, { $inc: { stock: quantity, sold: -quantity } });
    }
    throw error;
  }
};

const verifyReference = async (reference) => {
  const response = await axios.get('https://api.flutterwave.com/v3/transactions/verify_by_reference', {
    params: { tx_ref: reference },
    headers: flutterwaveHeaders(),
  });
  if (response.data?.status !== 'success' || response.data.data?.status !== 'successful') {
    throw new Error('Payment verification failed');
  }

  const data = response.data.data;
  if (data.tx_ref !== reference || data.currency !== 'NGN') {
    throw new Error('Payment verification failed');
  }

  return {
    reference: data.tx_ref,
    amount: Math.round(Number(data.amount) * 100),
    metadata: data.meta || {},
  };
};

const getVerifiedPayment = async (reference) => {
  const transaction = await verifyReference(reference);
  const intent = await PaymentIntent.findOne({ reference: transaction.reference }).lean();
  return {
    ...transaction,
    metadata: intent?.metadata || transaction.metadata,
  };
};

const initializePayment = async (req, res, next) => {
  try {
    const { email, items, address, customerName, customerPhone } = req.body;
    const fulfillmentType = req.body.fulfillmentType || 'delivery';
    const userId = req.user?.id || req.user?._id;
    if (!['delivery', 'pickup'].includes(fulfillmentType) ||
        !/^\S+@\S+\.\S+$/.test(email || '') ||
        (fulfillmentType === 'delivery' && !validDeliveryAddress(address)) ||
        !customerName?.trim() || !customerPhone?.trim()) {
      return res.status(400).json({ success: false, message: 'Provide valid contact details and delivery address, or choose store pickup' });
    }
    if (!flutterwaveSecretKey()) return res.status(500).json({ success: false, message: 'Flutterwave is not configured.' });

    const orderItems = await buildOrderItems(items);
    const subtotal = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const orderAddress = fulfillmentType === 'pickup'
      ? { line1: PICKUP_ADDRESS, state: '', lga: '' }
      : { line1: address.line1.trim(), state: address.state.trim(), lga: address.lga.trim() };
    const deliveryFee = fulfillmentType === 'pickup' ? 0 : await getDeliveryFee(orderAddress.state, orderAddress.lga);
    const amount = subtotal + deliveryFee;
    const txRef = `GS-${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
    const metadata = {
      ...(userId && { userId: String(userId) }),
      items: orderItems,
      fulfillmentType,
      deliveryFee,
      subtotal,
      address: orderAddress,
      customerName: customerName.trim(),
      customerEmail: email.trim().toLowerCase(),
      customerPhone: customerPhone.trim(),
    };

    await PaymentIntent.create({ reference: txRef, metadata });

    const response = await axios.post('https://api.flutterwave.com/v3/payments', {
      tx_ref: txRef,
      amount,
      currency: 'NGN',
      redirect_url: `${process.env.CLIENT_URL}/payment/callback`,
      customer: {
        email: email.trim().toLowerCase(),
        name: customerName.trim(),
        phonenumber: customerPhone.trim(),
      },
      customizations: {
        title: 'GadgetSpot',
        description: 'GadgetSpot order payment',
        logo: `${process.env.CLIENT_URL}/gadgetspot-logo.png`,
      },
      meta: metadata,
    }, { headers: flutterwaveHeaders() });

    if (response.data?.status !== 'success' || !response.data.data?.link) {
      throw new Error('Flutterwave did not return a checkout link');
    }

    return res.status(200).json({
      success: true,
      data: {
        authorization_url: response.data.data.link,
        tx_ref: txRef,
      },
    });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    if (error.message?.includes('cart item') || error.message?.includes('products')) return res.status(400).json({ success: false, message: error.message });
    if (error.response?.data?.message) return res.status(502).json({ success: false, message: error.response.data.message });
    return next(error);
  }
};

const verifyPayment = async (req, res, next) => {
  try {
    const { reference } = req.params;
    if (!reference || reference.length > 200) return res.status(400).json({ success: false, message: 'Invalid payment reference' });
    const transaction = await getVerifiedPayment(reference);
    const order = await createPaidOrder(transaction);
    return res.status(200).json({ success: true, message: 'Payment verified', order });
  } catch (error) {
    if (error.message === 'Payment verification failed' || error.message?.includes('metadata') || error.message?.includes('amount') || error.message?.includes('stock')) return res.status(400).json({ success: false, message: error.message });
    if (error.response?.data?.message) return res.status(502).json({ success: false, message: error.response.data.message });
    return next(error);
  }
};

const verifyGuestPayment = async (req, res, next) => {
  try {
    const { reference } = req.params;
    if (!reference || reference.length > 200) return res.status(400).json({ success: false, message: 'Invalid payment reference' });
    const transaction = await getVerifiedPayment(reference);
    if (transaction.metadata?.userId) return res.status(403).json({ success: false, message: 'Use the signed-in verification route for this payment' });
    const order = await createPaidOrder(transaction);
    return res.status(200).json({ success: true, message: 'Payment verified', order });
  } catch (error) {
    if (error.message === 'Payment verification failed' || error.message?.includes('metadata') || error.message?.includes('amount') || error.message?.includes('stock')) return res.status(400).json({ success: false, message: error.message });
    if (error.response?.data?.message) return res.status(502).json({ success: false, message: error.response.data.message });
    return next(error);
  }
};

const flutterwaveWebhook = async (req, res, next) => {
  try {
    const signature = req.headers['verif-hash'];
    const secretHash = flutterwaveSecretHash();
    if (!secretHash) return res.status(500).json({ success: false, message: 'Flutterwave is not configured' });
    if (!signature || signature !== secretHash) return res.status(401).json({ success: false, message: 'Invalid Flutterwave signature' });
    const event = JSON.parse(req.body.toString('utf8'));
    if (event.event === 'charge.completed' && event.data?.status === 'successful' && event.data?.tx_ref) {
      const transaction = await getVerifiedPayment(event.data.tx_ref);
      await createPaidOrder(transaction);
    }
    return res.sendStatus(200);
  } catch (error) {
    return next(error);
  }
};

module.exports = { initializePayment, verifyPayment, verifyGuestPayment, flutterwaveWebhook };
