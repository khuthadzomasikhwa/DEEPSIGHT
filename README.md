# DeepSight

**AI-assisted retinal image classification and clinic management simulation.** Ophthalmologists upload a colour fundus photograph, an AI model suggests a possible finding, and the ophthalmologist confirms or corrects it and records a simulated clinical assessment.

> DeepSight demonstrates an experimental AI-assisted review workflow. It is not intended for clinical screening, diagnosis or treatment.

> **Academic Project Disclaimer:** DeepSight is a final-year academic project developed for educational and demonstration purposes. It is not an operational healthcare facility or a clinically validated diagnostic system. Do not submit real patient information.

Group 6 final-year project, 2026.

---

## What the system does

| Role | What they can do |
|---|---|
| **Patient** | Register and verify email, book and manage appointments, add beneficiaries (dependants), view their eye scans and reports, track post-treatment recovery, message the clinic, send feedback, use the DeepSight chat assistant |
| **Ophthalmologist** | See appointments, upload eye scans, run AI analysis, review results, write the diagnosis and report, message patients, view analytics |
| **Admin** | Approve and manage users, manage appointments, post announcements, answer enquiries and feedback, view records and analytics |

The Experimental AI model suggests one of five labels (normal, diabetic retinopathy, glaucoma, cataract, AMD) with an uncalibrated model score, or says **Uncertain** when it is not sure. An experimental rule-based filter attempts to reject unsuitable images, but it cannot reliably identify every invalid image.

## Tech stack

- **Website:** React 19 (Create React App), React Router 7
- **Backend services:** Supabase (Auth, PostgreSQL with Row Level Security, Storage, Realtime)
- **AI service:** Python, FastAPI, TensorFlow / Keras. MobileNetV2 transfer-learning classifier (299 px). A separate experimental glaucoma specialist (224 px) is retained for research but disabled in the API
- **Chat assistant:** served by the AI service, using Groq. The API key stays on the server

## Folder guide

```
src/         React website (pages in src/components, helpers in src/utils)
supabase/    Database migrations (SQL) and email templates
ml/          AI service (serve.py), experimental models, training notebooks, results
```

---

## 1. Run the website

Use Node.js 24 and npm 11, matching the reviewed development environment.

```bash
npm ci
cp .env.example .env      # Windows: copy .env.example .env
```

Open `.env` and fill in:

| Variable | Meaning |
|---|---|
| `REACT_APP_SUPABASE_URL` | Your Supabase project URL |
| `REACT_APP_SUPABASE_ANON_KEY` | Your Supabase **anon (public)** key. Never put the service_role key here |
| `REACT_APP_AI_API_URL` | Address of the AI service, default `http://127.0.0.1:8000` |
| `REACT_APP_PUBLIC_URL` | Optional. Address used inside emailed links so they open on a phone |

```bash
npm start                 # opens http://localhost:3000
```

## 2. Run the AI service

Use **Python 3.12**. The reviewed development environment uses Python 3.12.10.

```bash
cd ml
py -3.12 -m venv .venv            # Windows
.\.venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env              # configure the backend environment variables
python serve.py
```

The service runs at `http://127.0.0.1:8000`. Open `http://127.0.0.1:8000/health` to check basic service availability. This checks service and model-file availability, but does not verify successful model loading or inference.

The backend requires the following environment variables:

| Variable | Purpose |
|---|---|
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_ANON_KEY` | Supabase public anon key |
| `GROQ_API_KEY` | Optional external chat assistant API key |
| `ALLOWED_ORIGINS` | Explicitly permitted frontend origins |

AI prediction requires an authorised ophthalmologist account. The external chat assistant requires an authorised patient account.

The model files are located in `ml/models/`:

- `deepsight_final_model.keras` - 5-class MobileNetV2 classifier (cleaned v4)
- `deepsight_glaucoma_disc_binary.keras` - experimental optic-disc glaucoma specialist (disabled; failed acceptance criteria)

## 3. Set up the database

1. Create a Supabase project.
2. The initial database tables were created manually in the Supabase SQL editor. The migrations in `supabase/migrations/` document subsequent changes. A complete fresh-install database schema is not yet available. Do not apply these migrations blindly to an existing database.
3. In Supabase go to Authentication, URL Configuration and add your site address (and `http://localhost:3000`) to the allowed redirect URLs.
4. Use the HTML files in `supabase/templates/` as the confirmation, reset-password and change-email emails.

## 4. Model training

The notebooks in `ml/notebooks/` are numbered in the order they were run. See `ml/notebooks/README.txt` for what each one does. In short:

1. Combine three public datasets (ODIR-5K, ACRIMA, Retinal-disease) and split 70/15/15.
2. Transfer learning from MobileNetV2 (ImageNet): train the new head first, then fine-tune the last layers.
3. Audit labels, review suspect images (keep / relabel / drop) and retrain on the cleaned data.
4. Train a separate optic-disc model for glaucoma.

### Model evaluation

| Experiment | Accuracy | Macro F1 |
|---|---:|---:|
| Historical cleaned-v4 test | 76.3% | 74.0% |
| Historical cleaned-v4 cross-validation | 83.8% | 84.2% |
| Patient-grouped ensemble cross-validation | 76.4% | 78.3% |

The historical cleaned-v4 cross-validation has methodological
limitations, including previously trained starting weights and
reuse of evaluation folds for training-time validation.

The patient-grouped ensemble experiment uses a more rigorous
evaluation approach but does not evaluate the currently served
single model.

These results are historical research findings, not independently
verified clinical performance.

See [Model Evaluation and Limitations](ml/MODEL_EVALUATION.md)
for detailed results, methodological limitations and future work.

## Limitations

- Trained using externally sourced research datasets. Dataset and model redistribution permissions require verification.
- The "not an eye" check is a rule-based filter, not a trained classifier.
- Model scores are not calibrated clinical probabilities and do not establish diagnostic certainty.
- Early-stage glaucoma cannot be reliably detected from a single photograph.
- The AI result is stored with the scan, but it never becomes a patient's report until the ophthalmologist saves a diagnosis.

## Privacy and security

- Use fictional demonstration accounts and data only.
- Never upload real patient information or clinical images.
- Authentication and database access are controlled through Supabase.
- Eye-scan storage is private and uses authorised signed URLs.
- Backend credentials must remain in local environment files.
- The optional external chat assistant sends submitted questions
  to Groq after user consent.
- Do not include personal or medical information in chat questions.

Security hardening has been implemented, but comprehensive
runtime regression testing remains pending.

## Dataset attribution

See [Dataset Attribution and Model Distribution](ml/DATASET_ATTRIBUTION.md)
for training sources, licensing limitations and model distribution status.


## Troubleshooting

| Problem | Suggested action |
|---|---|
| Website does not start | Check Node.js and npm versions, then run `npm ci`. |
| Supabase connection fails | Verify the project URL and public anon key. |
| Email confirmation fails | Check Supabase email settings and redirect URLs. |
| Staff account cannot sign in | Confirm email verification and administrator approval. |
| AI service unavailable | Check that the Python backend is running and the authorised model file exists. |
| AI request returns 401 or 403 | Sign in using an active, approved account with the required role. |
| AI request returns 429 | Wait briefly before retrying. |
| External chatbot unavailable | Check the server-side Groq configuration or use offline assistance. |
| Database tables are missing | The complete fresh-install database schema is not yet available. |

Never share environment files, access tokens, registration codes
or real patient information when reporting problems.

## Reproducibility status

The reviewed development environment uses:

- Node.js 24 and npm 11
- Python 3.12.10
- TensorFlow 2.19.0
- React 19
- Supabase PostgreSQL

The JavaScript lockfile supports consistent dependency installation.
Python requirements document the reviewed backend dependencies.

A complete fresh database installation and end-to-end runtime
verification remain outstanding.

Trained model files are retained privately pending confirmation
of redistribution permissions.


## Database installation package

A reconstructed Supabase installation package is available
in [supabase/install](supabase/install/README.md).

It includes the database schema, authentication triggers,
private Storage configuration, Realtime configuration and
read-only installation checks.

Use a new dedicated Supabase project. Do not apply the
baseline to an existing database.

Fresh installation and end-to-end verification remain pending.


## Public Repository Status

This repository contains the source code of DeepSight,
a final-year academic project and portfolio demonstration.

- Training datasets and trained model weights are not
  distributed in this repository pending licensing clarification.
- AI prediction requires compatible model weights to be
  obtained separately.
- The database installation package has not yet been
  independently validated on a fresh Supabase project.
- Comprehensive runtime and deployment testing is ongoing.
- DeepSight is not a clinically validated medical system
  or an operational healthcare facility.
- Use fictional demonstration data only.
