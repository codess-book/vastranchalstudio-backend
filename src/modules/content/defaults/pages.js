/**
 * The starting words for About us, FAQs and the policy pages, used until the
 * team saves its own from the admin's Pages section. Words in {curly
 * brackets} are filled in from Settings, so the policies always match the
 * store rules. Policy text: a blank line starts a new paragraph, "- " a
 * bullet, "! " a highlighted note, and rows with " | " make a table (the
 * first row is the heading).
 * DRAFT text: the client (and ideally a lawyer) reviews it before launch.
 */
export const DEFAULT_ABOUT = {
  eyebrow: 'Our story',
  heading: 'Clothes for the moments you *remember.*',
  text: 'Vastranchal began with a simple idea: that the clothes we wear on our biggest days, and our everyday ones, should feel special without feeling out of reach.\n\nFrom silk sarees woven in the traditions of Kanjivaram and Banaras to easy co-ord sets for the office, every piece in our studio is chosen for how it looks, how it feels, and how long it will stay in your wardrobe.',
  // No photo until the team uploads one: About us needs it before saving.
  image: null,
  values: [
    {
      title: 'Chosen piece by piece',
      text: 'Every saree, kurta set and dress is picked by hand for its fabric, finish and drape.',
    },
    {
      title: 'Made with artisans',
      text: 'We work with weavers and small workshops, so traditional craft keeps its place in everyday wear.',
    },
    {
      title: 'Honest pricing',
      text: 'Fair prices and real discounts: no inflated MRPs, no surprises at checkout.',
    },
    {
      title: 'Care until it reaches you',
      text: 'Quality-checked, packed with care, shipped fast, and easy to return if it is not right.',
    },
  ],
  closing: {
    heading: 'Find your next *favourite.*',
    text: 'Questions about fit, fabric or an occasion? We love helping you choose.',
  },
};

export const DEFAULT_FAQ = [
  {
    id: 't1',
    topic: 'Orders',
    items: [
      {
        id: 'q11',
        q: 'How do I track my order?',
        a: 'Go to My Account → My Orders and open the order to see every step. You will also get the courier tracking number by email once it ships.',
      },
      {
        id: 'q12',
        q: 'Can I change or cancel my order?',
        a: 'You can cancel any order before it ships from My Orders. To change a size or address, message us on WhatsApp as soon as possible and we will help if it has not shipped yet.',
      },
    ],
  },
  {
    id: 't2',
    topic: 'Shipping',
    items: [
      {
        id: 'q21',
        q: 'How long does delivery take?',
        a: 'Orders ship within {dispatchHours} hours and usually arrive in {deliveryDays} working days. Check your pincode on any product page for an estimate.',
      },
      {
        id: 'q22',
        q: 'Is shipping free?',
        a: 'Yes, on orders of {freeShippingMin} or more. Below that, shipping is {shippingFee}.',
      },
      {
        id: 'q23',
        q: 'Do you offer Cash on Delivery?',
        a: 'Yes, on orders up to {codLimit} at most pincodes. Cash on Delivery has a {codFee} COD charge; paying online has none.',
      },
    ],
  },
  {
    id: 't3',
    topic: 'Returns & refunds',
    items: [
      {
        id: 'q31',
        q: 'What is your return policy?',
        a: 'You can return most items within {returnDays} days of delivery, unused and with tags, from My Account → My Orders. We arrange a free pickup.',
      },
      {
        id: 'q32',
        q: 'When will I get my refund?',
        a: 'Within {refundDays} working days after the returned item passes our quality check, to your original payment method (or to the UPI ID you give us, for Cash on Delivery orders).',
      },
    ],
  },
  {
    id: 't4',
    topic: 'Sizing & products',
    items: [
      {
        id: 'q41',
        q: 'How do I find my size?',
        a: 'Every product page has a size chart with measurements in inches and centimetres, plus a guide on how to measure. Still unsure? Message us and we will help you choose.',
      },
      {
        id: 'q42',
        q: 'Does a saree come with a blouse piece?',
        a: 'Most of our sarees come with an unstitched blouse piece. The product details on each page say whether it is included.',
      },
      {
        id: 'q43',
        q: 'Will the colour look exactly like the photo?',
        a: 'We shoot in natural light to keep colours true, but screens vary and handcrafted pieces can differ slightly from piece to piece.',
      },
    ],
  },
  {
    id: 't5',
    topic: 'Payments & account',
    items: [
      {
        id: 'q51',
        q: 'Which payment methods do you accept?',
        a: 'UPI, credit and debit cards, net banking, wallets and Cash on Delivery. Online payments are processed securely by Razorpay.',
      },
      {
        id: 'q52',
        q: 'Do I need an account to order?',
        a: 'Yes: sign up with your email and a password, or continue with Google. It takes a few seconds and lets you track your orders and returns.',
      },
    ],
  },
];

export const DEFAULT_POLICIES = {
  shipping: {
    title: 'Shipping',
    emphasis: 'policy',
    intro:
      'How and when your order reaches you. We ship across India with trusted courier partners.',
    updated: '2026-12-18',
    sections: [
      {
        id: 'charges',
        title: 'Shipping charges',
        text: 'Order value | Shipping\n{freeShippingMin} and above | Free\nBelow {freeShippingMin} | {shippingFee}\n\nCash on Delivery orders have a {codFee} COD charge. Pay online to skip it.',
      },
      {
        id: 'dispatch',
        title: 'Dispatch and delivery time',
        text: 'Orders are packed and handed to the courier within {dispatchHours} hours (excluding Sundays and public holidays).\n\nDelivery usually takes {deliveryDays} working days after dispatch, depending on your pincode. Metro cities are often faster; remote areas may take a little longer.\n\nYou can check the estimated delivery date for your pincode on any product page before ordering.',
      },
      {
        id: 'tracking',
        title: 'Tracking your order',
        text: 'Once your order ships you will get the courier name and tracking number by email.\n\nYou can also follow every step in My Account → My Orders.',
      },
      {
        id: 'cod',
        title: 'Cash on Delivery',
        text: 'Cash on Delivery is available on orders up to {codLimit} at most pincodes, for accounts with a confirmed email. You can pay the delivery partner in cash or by UPI. A {codFee} COD charge is added to Cash on Delivery orders; online payments have no extra charge.\n\nPlease keep the exact amount ready. Repeatedly refused COD orders may lead to COD being turned off for that account.',
      },
      {
        id: 'issues',
        title: 'Delays, damage and missing parcels',
        text: 'If your parcel is delayed beyond the estimated date, or arrives damaged or tampered with, contact us within 48 hours of delivery with photos of the package. We will sort it out with the courier and send a replacement or refund.\n\n! Please do not accept a parcel whose seal is visibly broken.',
      },
      {
        id: 'international',
        title: 'International shipping',
        text: 'We currently ship only within India.',
      },
    ],
  },
  returns: {
    title: 'Returns',
    emphasis: '& refunds',
    intro: 'Not the right fit? You can return most items within {returnDays} days of delivery.',
    updated: '2026-12-18',
    sections: [
      {
        id: 'window',
        title: '{returnDays}-day returns',
        text: 'You can ask for a return within {returnDays} days of delivery, from My Account → My Orders → Request return. Choose the pieces and tell us why; for a damaged or wrong item, add a photo of the issue and the label.\n\nWe review every request within a day and arrange a free pickup from your delivery address at most pincodes. Where pickup is not available, we will ask you to self-ship and reimburse the courier cost. You can withdraw a request until the pickup is booked.',
      },
      {
        id: 'conditions',
        title: 'Conditions',
        text: 'To be accepted, the item must be:\n\n- unused, unwashed and unaltered, with no stains, perfume or makeup marks;\n- returned with all original tags, labels and packaging;\n- for sarees: with the blouse piece uncut and the fall/pico (if any) not added by you.\n\nEvery return goes through a quality check. Items that fail it will be sent back to you.',
      },
      {
        id: 'not-returnable',
        title: 'Items that cannot be returned',
        text: '- items marked "Final sale" or bought in clearance;\n- customised, made-to-measure or stitched-to-order pieces;\n- jewellery, accessories and innerwear, for hygiene reasons;\n- free gifts that came with an order.',
      },
      {
        id: 'exchange',
        title: 'Need a different size?',
        text: 'We do not offer size exchanges yet. Return the piece for a refund and place a new order for the size you need: the new order ships right away, without waiting for the return.',
      },
      {
        id: 'refunds',
        title: 'Refunds',
        text: "Once the returned item passes the quality check, we start the refund the same day:\n\n- Prepaid orders (UPI, card, net banking, wallet): back to the original payment method through Razorpay. Banks usually take {refundDays} working days to show it.\n- Cash on Delivery orders: to the UPI ID you give us with the return request, with the UPI reference number in your email.\n\nYou get back what you paid for the piece. If the order used a coupon, the piece's share of the discount is not refunded. Shipping and the COD charge are not refunded, unless the item was damaged, defective or not what you ordered.",
      },
      {
        id: 'damaged',
        title: 'Damaged, defective or wrong items',
        text: 'If something arrives damaged, defective or different from what you ordered, tell us within 48 hours of delivery with photos. We will replace it or refund you in full, including shipping, at no cost to you.',
      },
    ],
  },
  cancellation: {
    title: 'Cancellation',
    emphasis: '& refunds',
    intro: 'Changed your mind? You can cancel an order until it ships.',
    updated: '2026-12-18',
    sections: [
      {
        id: 'by-you',
        title: 'Cancelling your order',
        text: 'You can cancel any order before it is shipped, from My Account → My Orders → Cancel order, or by messaging us on WhatsApp.\n\nOnce an order has shipped it can no longer be cancelled, but you can request a return after it arrives (see our Returns & Refunds policy).',
      },
      {
        id: 'by-us',
        title: 'Cancellations by us',
        text: 'Rarely, we may have to cancel an order: for example if the item fails our final quality check, goes out of stock, the address is not serviceable, or the order looks fraudulent. We will let you know right away and refund any amount paid in full.',
      },
      {
        id: 'refund-timeline',
        title: 'Refund timeline',
        text: 'Paid by | Refund to | Time\nUPI / wallet | Same UPI ID or wallet | {refundDays} working days\nCredit / debit card | Same card | {refundDays} working days\nNet banking | Same bank account | {refundDays} working days\nCash on Delivery | Nothing to refund if cancelled before delivery | —\n\nRefunds are processed through Razorpay. After we initiate a refund, the time it takes to show up depends on your bank.',
      },
    ],
  },
  privacy: {
    title: 'Privacy',
    emphasis: 'policy',
    intro:
      'How {businessName} collects, uses and protects your personal data, in line with the Digital Personal Data Protection Act, 2023 and the IT Act, 2000.',
    updated: '2026-12-18',
    sections: [
      {
        id: 'collect',
        title: 'What we collect',
        text: '- Account details: your name, email address, mobile number, and optionally your gender and birthday. If you continue with Google, we receive your name, email and Google account id from Google.\n- Order details: delivery addresses, items bought, order history, and for returns the reason, photos and UPI ID you give us.\n- Payment details: handled entirely by our payment partner Razorpay. We never see or store your full card number, CVV or UPI PIN.\n- Usage data: pages visited, device and browser type, collected through cookies to keep you logged in and to improve the store.',
      },
      {
        id: 'use',
        title: 'How we use it',
        text: '- to process, ship and deliver your orders, and handle returns and refunds;\n- to send order, return and refund updates by email;\n- to keep your account secure (sign-in, password reset and email confirmation links);\n- to send offers and new arrivals, only if you opt in. You can opt out at any time;\n- to prevent fraud and meet legal and tax obligations.',
      },
      {
        id: 'share',
        title: 'Who we share it with',
        text: 'We never sell your personal data. We share only what is needed with:\n\n- courier partners (name, phone and address) to deliver your order and pick up returns;\n- Razorpay, to process payments and refunds;\n- our email provider (Brevo), to send you order and account emails;\n- Cloudinary, which stores the photos you upload with a return;\n- Google, only if you choose to sign in with Google;\n- government authorities, when required by law.',
      },
      {
        id: 'security',
        title: 'How we protect it',
        text: 'Your data is sent over encrypted connections (HTTPS) and stored on secure servers. Passwords are stored only in hashed form, and access to customer data is limited to staff who need it.',
      },
      {
        id: 'rights',
        title: 'Your rights',
        text: 'You can view and update your details in My Account at any time. You can also ask us to correct your data, withdraw consent for marketing, or delete your account and personal data, subject to records we must keep by law (such as tax invoices). Write to our grievance officer (see the Contact page); we reply within 30 days.',
      },
      {
        id: 'retention',
        title: 'How long we keep it',
        text: 'We keep your account data while your account is active. Order and invoice records are kept for as long as tax laws require (currently up to 8 years).',
      },
      {
        id: 'cookies',
        title: 'Cookies',
        text: 'We use essential cookies to keep you logged in and remember your bag, and analytics cookies to understand how the store is used. You can clear cookies in your browser settings at any time.',
      },
    ],
  },
  terms: {
    title: 'Terms',
    emphasis: '& conditions',
    intro: 'The terms that apply when you use this website and buy from {businessName}.',
    updated: '2026-12-18',
    sections: [
      {
        id: 'about',
        title: 'About these terms',
        text: 'By using this website or placing an order, you agree to these terms, together with our Shipping, Returns & Refunds, Cancellation and Privacy policies. We may update these terms from time to time; the version on this page applies to your order.',
      },
      {
        id: 'account',
        title: 'Your account',
        text: 'You must be 18 or older to buy, or use the store under the supervision of a parent or guardian. Please keep your login details private; you are responsible for activity on your account.',
      },
      {
        id: 'products',
        title: 'Products, colours and pricing',
        text: 'We take care to show our products accurately. Colours may look slightly different because of screen settings and lighting, and handcrafted pieces can have small variations in weave, print or embroidery. These are a sign of handwork, not a defect.\n\nAll prices are in Indian Rupees and include GST. Prices and offers can change without notice; the price at the time you place your order applies.',
      },
      {
        id: 'orders',
        title: 'Orders and payment',
        text: 'Your order is confirmed when you receive an order confirmation. We may decline or cancel an order in case of a pricing error, stock issue, unserviceable address or suspected fraud, and will refund any amount paid in full.\n\nOnline payments are processed securely by Razorpay. Cash on Delivery is subject to the limits and the COD charge in our Shipping policy, and may be turned off for an account after repeatedly refused parcels.',
      },
      {
        id: 'coupons',
        title: 'Coupons and offers',
        text: 'Coupons cannot be exchanged for cash, cannot be combined unless stated, and may have a minimum order value and expiry date. Misuse of offers may lead to order cancellation.',
      },
      {
        id: 'ip',
        title: 'Content and trademarks',
        text: 'All photos, text, logos and designs on this website belong to {businessName} and may not be copied or used without written permission.',
      },
      {
        id: 'liability',
        title: 'Liability',
        text: 'To the extent allowed by law, our liability for any order is limited to the amount you paid for it. We are not responsible for delays caused by events outside our control, such as natural disasters, strikes or courier disruptions.',
      },
      {
        id: 'law',
        title: 'Governing law and disputes',
        text: 'These terms are governed by the laws of India. We will always try to resolve any concern with you directly first; please reach out to our support team or grievance officer (see the Contact page).',
      },
    ],
  },
};
