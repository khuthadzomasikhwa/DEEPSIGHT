import { supabase } from '../supabase/client';
/**
 * DeepSight patient assistant.
 * Falls back to curated answers if the API is unavailable.
 */

/** Lightweight offline answers when Groq is unavailable. */
export function getOfflineEyeCareAnswer(question, { patientName = '' } = {}) {
  const q = (question || '').toLowerCase().trim();
  const hello = patientName ? `Hello ${patientName}!` : 'Hello!';

  if (/^(ok|okay|okey|thanks|thank you|ty|cool|alright|got it|sure)\b/.test(q)) {
    return `${hello} You're welcome. Ask anytime about booking, pricing, beneficiaries, scans, or eye-health topics.`;
  }

  if (/^(hi|hello|hey|good (morning|afternoon|evening)|how are you|how's it going)\b/.test(q)) {
    return `${hello} I'm DeepSight AI Assistant  -  your patient guide on DeepSight.\n\nI can help with eye conditions, exam prep, DeepSight booking, beneficiaries, viewing scans your ophthalmologist uploads, contact details, and welcome-page information such as pricing.\n\nWhat would you like to know?`;
  }

  if (
    q.includes("don't understand") ||
    q.includes('dont understand') ||
    q.includes("i don't get") ||
    q.includes('what do you mean') ||
    q === 'why' ||
    q === 'what' ||
    q === 'huh'
  ) {
    return `${hello} No problem — ask me anything about DeepSight as a patient.\n\nFor example:\n- How do I book an appointment?\n- What does a comprehensive exam cost?\n- How do beneficiaries work?\n- What is glaucoma?\n- What is the support email?\n\nType a short question and I will explain it in simple words.`;
  }

  if (q.includes('glaucoma')) {
    return "**Glaucoma** is a group of eye conditions that can damage the optic nerve, often linked to raised eye pressure.\n\n**Key points:**\n-  Often few early symptoms\n-  Can cause permanent vision loss if untreated\n-  Detected with regular comprehensive eye exams\n-  Managed with drops, laser, or surgery\n\n**Risk factors:** age over 40, family history, high eye pressure, diabetes, high blood pressure.\n\nOn DeepSight you can book a **Glaucoma Screening (R3,750)** or chat with your ophthalmologist after they confirm your booking.";
  }

  if (q.includes('diabetic retinopathy') || (q.includes('diabetic') && q.includes('eye'))) {
    return "**Diabetic retinopathy** is a diabetes-related eye disease caused by damage to retinal blood vessels.\n\nDeepSight demonstrates experimental AI classification; it is not a clinically validated diagnostic service. Book **Diabetic Retinopathy Screening (R3,125)** under Book Appointment.";
  }

  if (q.includes('cataract')) {
    return "**Cataracts** cloud the eye's natural lens and cause blurry or dim vision.\n\nYou can book a **Cataract Evaluation (R2,500)** on DeepSight. Surgery pricing on the Welcome page starts around R25,000+ per eye  -  discuss that with your ophthalmologist.";
  }

  if (q.includes('macular degeneration') || q.includes('amd')) {
    return "**Age-related macular degeneration (AMD)** affects central vision. DeepSight lists it among conditions the AI helps detect. Book a comprehensive exam and follow up with your ophthalmologist for monitoring.";
  }

  if (q.includes('price') || q.includes('cost') || q.includes('how much') || q.includes('rands') || q.includes('zar')) {
    return "**DeepSight simulated prices (ZAR)** from the Welcome page:\n-  Consultation / general: R1,100\n-  Comprehensive Eye Exam: R2,500\n-  Pediatric visit: R250\n-  Glaucoma Screening: R3,750\n-  Diabetic Retinopathy Screening: R3,125\n-  Emergency Eye Care: R2,000\n-  Contact Lens Fitting: R1,875\n\nBook Appointment shows the live estimate. Medical aid and payment plans are demonstration features only.";
  }

  if (q.includes('contact') || q.includes('email') || q.includes('phone') || q.includes('where') || q.includes('address') || q.includes('hours')) {
    return "**DeepSight (patient support)**\n-  Email: deepsight.support@gmail.com\n-  Location: Polokwane, Limpopo, South Africa\n-  Simulated support hours: Mon-Sat 08:00-17:00; Sunday closed\n-  For medical emergencies, contact your nearest hospital or local emergency services.\n\nClinic bookings in the app are not available on Sundays.";
  }

  if (q.includes('accessib') || q.includes('larger text') || q.includes('visually impair') || q.includes('screen reader') || q.includes('font size') || q.includes('bigger text')) {
    return "Use the round **Accessibility** button at the bottom-right of any DeepSight page. You can press **Read this page aloud** to hear the page (press **Stop reading** to stop), or turn on **Larger text** or **Easier to see**. These options do not change bookings, scans, or clinic records.";
  }

  if (q.includes('book') || q.includes('appointment') || q.includes('beneficiary') || q.includes('deepsight') || q.includes('scan') || q.includes('profile')) {
    return "As a **patient** on DeepSight you can:\n-  **Book Appointment** for yourself or a beneficiary (pending until confirmed; no Sunday slots)\n-  **My Appointments**  -  edit only while pending; after confirmed, cancel and rebook if needed\n-  **Chat** with your ophthalmologist after they confirm\n-  **View** scans and reports your ophthalmologist uploaded (you cannot upload scans)\n-  **My Profile**  -  phone, address, email, password, beneficiaries; identity fields are locked (email deepsight.support@gmail.com)\n\nI can't see your private appointment list in this chat  -  use the dashboard menus for that.";
  }

  if (q.includes('eye exam') || q.includes('checkup') || (q.includes('how often') && q.includes('eye'))) {
    return "**Eye exam frequency (general guide):**\n-  Adults 18-60: every 1-2 years\n-  Over 60: yearly\n-  Diabetes / higher risk: yearly or as advised\n-  Children: around 6 months, age 3, before school, then every 1-2 years\n\nBook a Comprehensive Eye Exam (R2,500) or Pediatric visit (R250) in DeepSight.";
  }

  if (q.includes('surgery') || q.includes('recovery') || q.includes('after surgery')) {
    return "**General post-eye surgery tips:** follow your own ophthalmologist's drops and follow-ups. Avoid rubbing the eye, swimming, heavy lifting, and makeup until cleared.\n\nWelcome-page procedure prices are estimates (e.g. cataract surgery R25,000+ per eye). Confirm with your specialist.";
  }

  if (q.includes('dry eye') || q.includes('dry eyes')) {
    return "**Dry eye** happens when tears are insufficient or poor quality. Artificial tears and lid hygiene often help. Your DeepSight ophthalmologist can diagnose the cause.";
  }

  if (q.includes('floater')) {
    return "**Floaters** are spots or cobwebs in vision. **Seek urgent care** for a sudden burst of floaters, flashes, or a curtain/shadow over vision.";
  }

  if (q.includes('contact lens') || q.includes('contacts')) {
    return "**Contact lens safety:** wash hands, fresh solution, never tap water, don't sleep in lenses unless prescribed. DeepSight offers Contact Lens Fitting (R1,875).";
  }

  if (q.includes('computer') || q.includes('digital') || q.includes('screen') || q.includes('eye strain')) {
    return "**20-20-20 rule:** every 20 minutes, look 20 feet away for 20 seconds. If headaches or blur persist, book an exam on DeepSight.";
  }

  if (q.includes('child') || q.includes('kid') || q.includes('children') || q.includes('pediatric')) {
    return "DeepSight offers a **Pediatric Eye Concern** visit at **R250**. You can also book for a child listed as a beneficiary under My Profile.";
  }

  if (q.includes('pain') || q.includes('hurt') || q.includes('ache') || q.includes('sore')) {
    return `${hello} Eye pain should be checked by an ophthalmologist — I cannot diagnose it here.\n\nArrange an assessment with a qualified eye care professional. For sudden or severe eye pain, seek urgent medical care.\n\n**Seek urgent care now** if you also have sudden vision loss, flashes, a curtain over vision, nausea, injury, or a chemical splash. Contact your nearest hospital or local emergency services.`;
  }

  if (
    q.includes('emergency') ||
    q.includes('sudden') ||
    q.includes('urgent') ||
    q.includes('flashes') ||
    q.includes('curtain') ||
    q.includes('shadow')
  ) {
    return "**Seek urgent eye care now if you have:** sudden vision loss, flashes, a curtain/shadow, many new floaters, severe pain with nausea, injury, or chemical splash.\n\nGo to your nearest hospital emergency unit or contact local emergency services.";
  }

  return `${hello} I'm DeepSight AI Assistant for patients. I can help with eye-health education and how to use DeepSight (booking, profile, beneficiaries, viewing scans, contact and pricing).\n\nThe live AI service is temporarily unavailable — try a more specific question, or use Book Appointment / My Appointments on your dashboard.`;
}

function getAssistantUrl() {
  const base = String(process.env.REACT_APP_AI_API_URL || '').trim().replace(/\/$/, '');
  return base ? `${base}/assistant` : '';
}

/** The Groq key lives on the DeepSight AI server (ml/serve.py), never in the browser. */
async function callAssistantServer(messages) {
  const url = getAssistantUrl();
  if (!url) throw new Error('assistant_unavailable');

  const { data, error } = await supabase.auth.getSession();
  const token = data?.session?.access_token;

  if (error || !token) {
    throw new Error('assistant_unavailable');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35000);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ messages }),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    const text = String(data?.answer || '').trim();
    if (!response.ok || !text) throw new Error('assistant_unavailable');
    return { answer: text, source: data.source || 'assistant' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ask DeepSight AI. Falls back to offline answers if the AI server is unavailable.
 */
export async function askDeepSightAssistant(userQuestion, chatHistory = [], context = {}) {
  const question = String(userQuestion || '').trim();
  const patientName = context.patientName || '';
  if (!question) {
    return { answer: 'Please type a question and I will help.', source: 'offline' };
  }

  const urgent = /sudden vision loss|lost (my )?(sight|vision)|cannot see|can't see|chemical splash|chemical injury|eye trauma|severe eye pain|curtain|sudden double vision|new flashes|sudden floaters/i;

  if (urgent.test(question)) {
    return {
      answer: 'These symptoms may require urgent medical attention. Seek immediate assessment at a real hospital or emergency eye-care service. DeepSight is an academic simulation.',
      source: 'offline',
    };
  }

  const consent = window.confirm(
    'DeepSight is an academic prototype. Your current question will be sent to Groq, an external AI provider. Do not share names, contact details, medical records or other private information. Continue?'
  );

  if (!consent || question.length > 4000) {
    return {
      answer: getOfflineEyeCareAnswer(question, { patientName }),
      source: 'offline',
    };
  }

  const messages = [{ role: 'user', content: question }];

  try {
    return await callAssistantServer(messages);
  } catch (_) {
    return { answer: getOfflineEyeCareAnswer(question, { patientName }), source: 'offline' };
  }
}
