import { useState } from 'react';
import { FiChevronDown, FiChevronUp, FiHelpCircle } from 'react-icons/fi';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';

const faqs = [
  {
    question: 'What payment methods do you accept?',
    answer: 'We accept bank transfers, card payments, and mobile wallet payments via Flutterwave. All transactions are secure and encrypted.',
  },
  {
    question: 'How long does delivery take?',
    answer: 'Delivery times vary by location. Most orders within Lagos and major cities are delivered within 1-5 business days. You will receive tracking updates once your order ships.',
  },
  {
    question: 'Are your products genuine?',
    answer: 'Yes. We source all products directly from authorized distributors and brand partners. Every product comes with the manufacturer warranty where applicable.',
  },
  {
    question: 'What is your return policy?',
    answer: 'We accept returns within 7 days of delivery for unused items in original packaging. Products must be in resalable condition. Please contact our support team to initiate a return.',
  },
  {
    question: 'How can I track my order?',
    answer: 'After placing an order, you can track its status from your account dashboard under "My Orders". You can also use the Track Order page. You will receive email updates at key delivery stages.',
  },
  {
    question: 'Do you accept payment on delivery?',
    answer: 'No, we do not accept payment on delivery. Payment is completed securely during checkout with Flutterwave.',
  },
];

const FAQ = () => {
  const [openFaq, setOpenFaq] = useState(0);

  return (
    <>
      <Navbar />
      <main className="min-h-screen bg-gradient-to-b from-sky-50/60 via-white to-white px-4 py-12 md:py-20">
        <div className="mx-auto max-w-4xl">
          <div className="mb-10 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-100 text-sky-500">
              <FiHelpCircle className="h-7 w-7" />
            </div>
            <p className="mb-2 text-sm font-bold uppercase tracking-[0.2em] text-sky-500">Support center</p>
            <h1 className="text-3xl font-display font-normal text-slate-900 md:text-5xl">
              Frequently Asked <span className="text-sky-500">Questions</span>
            </h1>
            <p className="mx-auto mt-4 max-w-xl text-sm font-medium text-slate-500 md:text-base">
              Find quick answers about payments, delivery, products, returns, and order tracking.
            </p>
          </div>

          <div className="space-y-3">
            {faqs.map((item, index) => (
              <div
                key={item.question}
                className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm"
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(openFaq === index ? null : index)}
                  className="flex w-full items-center justify-between p-5 text-left"
                  aria-expanded={openFaq === index}
                >
                  <span className="pr-4 font-semibold text-slate-800">{item.question}</span>
                  <span className="shrink-0 text-slate-400">
                    {openFaq === index ? <FiChevronUp size={20} /> : <FiChevronDown size={20} />}
                  </span>
                </button>
                <div
                  className={`overflow-hidden px-5 transition-all duration-300 ${
                    openFaq === index ? 'max-h-40 pb-5 opacity-100' : 'max-h-0 opacity-0'
                  }`}
                >
                  <p className="text-sm leading-relaxed text-slate-500">{item.answer}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </main>
      <Footer className="mt-0" />
    </>
  );
};

export default FAQ;
