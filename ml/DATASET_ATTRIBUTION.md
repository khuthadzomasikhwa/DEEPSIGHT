# Dataset Attribution and Model Distribution

DeepSight is an academic software engineering and machine
learning project. Its models are experimental and have not
been clinically validated.

## Dataset sources

| Dataset | Source | Recorded licence |
|---|---|---|
| ODIR-5K | [Kaggle](https://www.kaggle.com/datasets/andrewmvd/ocular-disease-recognition-odir5k) | Other / unspecified |
| ACRIMA | [Kaggle](https://www.kaggle.com/datasets/orvile/acrima-glaucoma-assessment-using-fundus-images) | CC BY 4.0 |
| Retinal Disease | [Kaggle](https://www.kaggle.com/datasets/athuljosephthomas/retinal-disease-image-classification) | CC BY-NC 4.0 |
| ORIGA | Original research dataset | Verification pending |
| AIROGS | [Official challenge](https://airogs.grand-challenge.org/data-and-challenge/) | CC BY-NC-ND |

These sources were identified during the review of DeepSight's
research history. Exact dataset versions, upstream ownership
and model-specific provenance require further verification.

## Attribution

Credit belongs to the original dataset creators, participating
research institutions, annotators and dataset contributors.

DeepSight does not claim ownership of third-party training data.

## Trained models

- deepsight_final_model.keras: Experimental five-class classifier.
- deepsight_glaucoma_disc_binary.keras: Research specialist,
  disabled in the serving API.

Both models are retained privately while public redistribution
permissions are being established.

Permission to publish the academic project does not automatically
grant redistribution rights for third-party datasets or models.

## Distribution policy

- Do not redistribute original training images.
- Do not include patient information or clinical records.
- Respect applicable dataset licences and attribution requirements.
- Verify model-weight redistribution rights before public release.
- Do not use DeepSight for clinical diagnosis or treatment.

## Evaluation

See [MODEL_EVALUATION.md](MODEL_EVALUATION.md) for recorded
experimental results and methodological limitations.
