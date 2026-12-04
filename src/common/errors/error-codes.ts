/**
 * Every business error has a stable code (for the app) and a message in both languages
 * (shown to the person). Add new codes here only.
 */
export const ERROR_MESSAGES = {
  VALIDATION_FAILED: { en: 'Some details are missing or wrong', hi: 'कुछ जानकारी गलत या अधूरी है' },
  UNAUTHENTICATED: { en: 'Please log in again', hi: 'कृपया फिर से लॉगिन करें' },
  SESSION_ENDED: { en: 'You have been signed out. Please log in again', hi: 'आप साइन आउट हो गए हैं। कृपया फिर से लॉगिन करें' },
  FORBIDDEN: { en: 'You are not allowed to do this', hi: 'आपको यह करने की अनुमति नहीं है' },
  NOT_FOUND: { en: 'Not found', hi: 'नहीं मिला' },
  RATE_LIMITED: { en: 'Too many attempts, please wait', hi: 'बहुत ज़्यादा कोशिशें, थोड़ा रुकें' },
  INTERNAL: { en: 'Something went wrong', hi: 'कुछ गड़बड़ हो गई' },

  INVALID_PHONE: { en: 'Enter a valid 10-digit Indian mobile number', hi: '10 अंकों का सही मोबाइल नंबर डालें' },
  BOT_CHECK_FAILED: { en: 'Security check failed, try again', hi: 'सुरक्षा जाँच विफल, फिर कोशिश करें' },
  OTP_COOLDOWN: { en: 'Please wait before requesting a new OTP', hi: 'नया OTP माँगने से पहले थोड़ा रुकें' },
  OTP_LIMIT: { en: 'Too many OTPs requested, try after an hour', hi: 'बहुत OTP माँगे गए, एक घंटे बाद कोशिश करें' },
  OTP_INVALID: { en: 'Wrong or expired OTP', hi: 'OTP गलत है या समय खत्म हो गया' },
  OTP_DELIVERY_FAILED: { en: 'Could not send OTP on WhatsApp', hi: 'WhatsApp पर OTP नहीं भेज सके' },
  GOOGLE_TOKEN_INVALID: { en: 'Google sign-in failed', hi: 'Google लॉगिन विफल' },
  REFRESH_INVALID: { en: 'Session expired, please log in again', hi: 'सेशन खत्म, फिर से लॉगिन करें' },
  ACCOUNT_SUSPENDED: { en: 'This account is suspended', hi: 'यह खाता बंद कर दिया गया है' },
  PHONE_TAKEN: { en: 'This number is linked to another account', hi: 'यह नंबर किसी और खाते से जुड़ा है' },
  PHONE_LOGIN_DISABLED: { en: 'Please sign in with Google', hi: 'कृपया Google से लॉगिन करें' },
  PHONE_VERIFY_LIMIT: { en: 'Too many verification attempts today. Please try again tomorrow.', hi: 'आज बहुत बार कोशिश हो गई। कल फिर कोशिश करें।' },
  PHONE_ALREADY_VERIFIED: { en: 'This number is already verified on your account', hi: 'यह नंबर आपके खाते में पहले से वेरिफ़ाइड है' },
  EMAIL_TAKEN: { en: 'This email is linked to another account', hi: 'यह ईमेल किसी और खाते से जुड़ा है' },
  ROLE_NOT_ALLOWED: { en: 'This role cannot be chosen', hi: 'यह भूमिका नहीं चुनी जा सकती' },

  PHONE_NOT_VERIFIED: { en: 'Verify your mobile number first', hi: 'पहले अपना मोबाइल नंबर सत्यापित करें' },
  WORKER_PROFILE_INCOMPLETE: { en: 'Complete your profile first', hi: 'पहले अपनी प्रोफ़ाइल पूरी करें' },
  UNKNOWN_SKILL: { en: 'Unknown skill', hi: 'यह काम सूची में नहीं है' },
  UNKNOWN_AREA: { en: 'Unknown area', hi: 'यह इलाका सूची में नहीं है' },
  AGREEMENT_OUTDATED: { en: 'A newer agreement must be accepted', hi: 'नया समझौता स्वीकार करना होगा' },

  WORKER_NOT_CONTACTABLE: { en: 'This worker cannot be contacted right now', hi: 'इस कारीगर से अभी संपर्क नहीं हो सकता' },
  REVEAL_LIMIT: { en: 'Daily limit for viewing numbers reached', hi: 'आज नंबर देखने की सीमा पूरी हो गई' },
  CANNOT_CONTACT_SELF: { en: 'You cannot contact yourself', hi: 'आप खुद से संपर्क नहीं कर सकते' },
  NO_LEAD_CREDITS: { en: 'This worker isn’t taking new customers right now', hi: 'यह कारीगर अभी नए ग्राहक नहीं ले रहा' },

  REVIEW_WINDOW: { en: 'You can rate between 24 hours and 30 days after contact', hi: 'संपर्क के 24 घंटे से 30 दिन के बीच रेटिंग दे सकते हैं' },
  REVIEW_EXISTS: { en: 'You already rated this contact', hi: 'आप पहले ही रेटिंग दे चुके हैं' },
  REVIEW_WORKER_RECENT: { en: 'You already rated this worker in the last 30 days', hi: 'आप पिछले 30 दिनों में इस कारीगर को रेटिंग दे चुके हैं' },
  REVIEW_NEEDS_HIRE: { en: 'Rate only after the work was done', hi: 'काम होने के बाद ही रेटिंग दें' },
  REVIEW_REPLY_EXISTS: { en: 'You already replied to this review', hi: 'आप पहले ही जवाब दे चुके हैं' },
  ALREADY_REPORTED: { en: 'You already reported this', hi: 'आप पहले ही रिपोर्ट कर चुके हैं' },

  PAYMENTS_DISABLED: { en: 'Payments are not available yet', hi: 'भुगतान अभी उपलब्ध नहीं है' },
  PAYMENT_KEYS_MISSING: { en: 'Payment gateway keys are not configured', hi: 'भुगतान की चाबियाँ सेट नहीं हैं' },
  PAYMENT_GATEWAY_ERROR: { en: 'Payment gateway error', hi: 'भुगतान गेटवे में गड़बड़ी' },
  WEBHOOK_SIGNATURE_INVALID: { en: 'Invalid webhook signature', hi: 'अमान्य वेबहुक' },
  PAYMENT_GATEWAY_UNAVAILABLE: { en: 'Payments are not reachable right now. Nothing was charged — please try again in a minute.', hi: 'अभी भुगतान सेवा से जुड़ नहीं पा रहे। कोई पैसा नहीं कटा — एक मिनट बाद फिर कोशिश करें।' },
  PAYMENT_KEYS_INVALID: { en: 'Payment gateway keys were rejected', hi: 'भुगतान की चाबियाँ अमान्य हैं' },
  PAYMENT_SIGNATURE_INVALID: { en: 'We couldn’t confirm this payment. If money was taken, it will be checked automatically.', hi: 'हम इस भुगतान की पुष्टि नहीं कर पाए। अगर पैसे कटे हैं तो अपने-आप जाँच होगी।' },
  REFUND_IN_PROGRESS: { en: 'A refund for this payment is already in progress', hi: 'इस भुगतान का रिफंड पहले से चल रहा है' },
  NOT_REFUNDABLE: { en: 'Only paid payments can be refunded', hi: 'सिर्फ़ पूरे हुए भुगतान का रिफंड हो सकता है' },
  USER_HAS_PAYMENTS: { en: 'This user has payments on record, so they can only be disabled', hi: 'इस यूज़र के भुगतान दर्ज हैं, इसलिए इसे सिर्फ़ बंद किया जा सकता है' },
  REFUND_FAILED: { en: 'Razorpay did not accept the refund. Nothing was refunded.', hi: 'Razorpay ने रिफंड स्वीकार नहीं किया। कोई रिफंड नहीं हुआ।' },
  SETTING_UNKNOWN: { en: 'Unknown setting', hi: 'अज्ञात सेटिंग' },

  STORAGE_NOT_CONFIGURED: { en: 'Photo upload is not available yet', hi: 'फ़ोटो अपलोड अभी उपलब्ध नहीं है' },
  UPLOAD_TYPE_NOT_ALLOWED: { en: 'Only JPG, PNG or WebP photos are allowed', hi: 'केवल JPG, PNG या WebP फ़ोटो डाल सकते हैं' },
  UPLOAD_TOO_LARGE: { en: 'Photo is too large', hi: 'फ़ोटो बहुत बड़ी है' },
  UPLOAD_NOT_FOUND: { en: 'Upload not found, please try again', hi: 'अपलोड नहीं मिला, फिर से कोशिश करें' },

  REFERRAL_CODE_INVALID: { en: 'This referral code is not valid', hi: 'यह रेफ़रल कोड सही नहीं है' },
  ALREADY_REFERRED: { en: 'A referral is already recorded for you', hi: 'आपका रेफ़रल पहले ही दर्ज है' },
  REFERRAL_WINDOW_CLOSED: { en: 'Referral codes can only be added in the first 7 days', hi: 'रेफ़रल कोड केवल पहले 7 दिनों में जोड़ा जा सकता है' },
  CANNOT_REFER_SELF: { en: 'You cannot use your own code', hi: 'आप अपना ही कोड नहीं डाल सकते' },
  CODE_TAKEN: { en: 'This code already exists', hi: 'यह कोड पहले से मौजूद है' },
  UNKNOWN_CITY: { en: 'Please choose a city from the list', hi: 'कृपया सूची से शहर चुनें' },
  EMAIL_FROM_GOOGLE: { en: 'This email comes from your Google sign-in and cannot be changed here', hi: 'यह ईमेल आपके Google लॉगिन से है, इसे यहाँ नहीं बदला जा सकता' },
  ALREADY_EXISTS: { en: 'This already exists — use a different name or code', hi: 'यह पहले से मौजूद है — दूसरा नाम या कोड डालें' },
  PHONE_VERIFICATION_OFF: { en: 'Phone verification is not in use right now', hi: 'मोबाइल सत्यापन अभी बंद है' },
  PHONE_VERIFICATION_REQUIRED: { en: 'Verify your number with the code we send you', hi: 'भेजे गए कोड से अपना नंबर सत्यापित करें' },
} as const;

export type ErrorCode = keyof typeof ERROR_MESSAGES;
