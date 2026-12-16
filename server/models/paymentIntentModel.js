const mongoose = require('mongoose');

const paymentIntentSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true, unique: true, index: true },
    metadata: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('PaymentIntent', paymentIntentSchema);
