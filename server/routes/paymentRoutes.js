const express = require('express')
const router = express.Router()
const { optionalProtect } = require('../middleWares/authMiddleware')
const { initializePayment, verifyPayment, verifyGuestPayment, flutterwaveWebhook } = require('../controller/paymentController')

router.post('/webhook', flutterwaveWebhook)
router.post('/initialize', optionalProtect, initializePayment)
router.get('/verify/:reference', verifyPayment)
router.get('/guest/verify/:reference', verifyGuestPayment)

module.exports = router
