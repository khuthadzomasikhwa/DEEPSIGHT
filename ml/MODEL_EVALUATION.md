# DeepSight - Model Evaluation and Limitations

## Intended use

DeepSight is a final-year academic software project demonstrating
retinal image classification within a simulated clinic environment.
It is not a clinically validated medical device.

## Main five-class model

Architecture: MobileNetV2.
Input: 299 x 299 RGB images.

Classes:
- Normal
- Diabetic retinopathy
- Glaucoma
- Cataract
- Age-related macular degeneration

### Historical cleaned-v4 evaluation

Source: notebooks/09_train_deepsight_cleaned_v4.ipynb

| Metric | Recorded result |
|---|---:|
| Test accuracy | 76.3% |
| Macro F1 | 74.0% |
| Macro recall | 76.6% |
| Test images | 971 |

| Class | Precision | Recall | F1 |
|---|---:|---:|---:|
| Normal | 0.801 | 0.711 | 0.753 |
| Diabetic retinopathy | 0.690 | 0.717 | 0.703 |
| Glaucoma | 0.419 | 0.562 | 0.480 |
| Cataract | 0.831 | 0.971 | 0.896 |
| AMD | 0.862 | 0.870 | 0.866 |

These are historical notebook results, not independently reproduced
performance estimates for the current API.

The notebook also records an error during the additional miss-pack
evaluation. Successful completion of its acceptance gate is therefore
not established by that output.

## Historical cleaned-v4 cross-validation

Reported accuracy: 0.838 +/- 0.008.
Reported macro F1: 0.842 +/- 0.012.

These results have important methodological limitations:

- Fold models start from previously trained cleaned-v3 weights.
- Prior training may overlap with held-out evaluation images.
- The held-out fold is used for validation during training.
- Image-level stratification does not guarantee patient independence.

These results must not be interpreted as independent estimates
of generalisation performance.

## Patient-grouped ensemble cross-validation

Source: notebooks/present/04_cross_validation_5class.ipynb

| Metric | Mean | Standard deviation |
|---|---:|---:|
| Accuracy | 0.764 | 0.020 |
| Macro F1 | 0.783 | 0.013 |

This experiment uses stratified patient-grouped folds for ODIR,
separate inner validation splits and ImageNet initialisation.

Patient identifiers were unavailable for some other datasets.
Cross-dataset duplicates and complete patient independence
have not been independently verified.

This experiment evaluates an ensemble training recipe, not the
single model currently configured in the API.

## Experimental glaucoma specialist

The binary glaucoma specialist failed its acceptance criteria.

| Metric | Recorded result |
|---|---:|
| Hard holdout ROC-AUC | 0.909 |
| Not-glaucoma recall | 0.805 |
| Glaucoma recall | 0.783 |
| Glaucoma missed at review threshold | 30.4% |

The specialist is retained for research purposes only.
Its inference is disabled in the current serving code.

## General limitations

- Single-label classification simplifies overlapping eye diseases.
- Dataset labels may contain errors.
- Patient-level independence is not established for every dataset.
- Image rejection and uncertainty rules are experimental.
- Model scores are not calibrated clinical probabilities.
- No prospective clinical validation has been performed.
- The revised API decision pipeline requires separate evaluation.
- Dataset and model redistribution permissions require verification.

## Future work

- Verify image-content duplicates across datasets.
- Establish patient-independent evaluation splits.
- Train each fold from independent initial weights.
- Reserve test data exclusively for final evaluation.
- Evaluate the exact serving pipeline on untouched data.
- Record dataset versions, split manifests and model checksums.

Original notebooks are retained as historical research records.
