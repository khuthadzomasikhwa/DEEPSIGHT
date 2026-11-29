DeepSight — notebooks in training order (live model path)
========================================================

Historical Colab trail (reference only):

01_train_deepsight_mobilenet.ipynb          Round 1 — ODIR only
02_train_deepsight_finetune.ipynb           Round 2 — + ACRIMA + Retinal
03_train_deepsight_hard_classes.ipynb       Round 3 — glaucoma/AMD boost
04_train_deepsight_glaucoma_r4.ipynb        Round 4 — glaucoma focus
05_audit_mislabelled_images.ipynb           Find suspect labels
06_review_mislabel_batches.ipynb            keep / relabel / drop
07_train_deepsight_cleaned_v2.ipynb         Retrain cleaned v2
08_train_deepsight_cleaned_v3.ipynb         Retrain cleaned v3
09_train_deepsight_cleaned_v4.ipynb         LIVE main CNN (299) = final model
14_cross_validate_deepsight_cleaned_v4.ipynb  Stratified 5-fold CV of the v4 recipe (does not replace the live model)
14_cross_validate_deepsight_cleaned_v4_colab_run.ipynb  Colab run with fold outputs

Results:
- ml/results/cross_validation/   per-fold table and mean ± std
10_train_deepsight_glaucoma_binary.ipynb    Disc binary v1
11_train_deepsight_glaucoma_binary_v2.ipynb Disc binary v2
12_train_deepsight_glaucoma_binary_v3.ipynb Disc binary v3
13_train_deepsight_glaucoma_binary_v4.ipynb Experimental disc model (224) - disabled

Mislabel review (ml/data/mislabel_review/):
- mislabel_suspects_to_review.csv        made by 05
- mislabel_suspects_in_progress.csv      reviewed in 06 (with reviewed_batch1.csv)
- mislabel_suspects_REVIEWED_COMPLETE.csv  final review: 552 images, keep 257 / relabel 138 / drop 157
- mislabel_suspects_part1-3.pdf          visual review sheets
07–09 upload the finished review (named REVIEWED_VISUAL.csv in the notebooks).

Current serving model and research artifact:
- models/deepsight_final_model.keras  (saved by notebook 09 as deepsight_mobilenetv2_cleaned_v4.keras, renamed)
- models/deepsight_glaucoma_disc_binary.keras (research only; disabled)

Earlier trained files that are not served live:
- models/unused/   (phase 1–2, first/second Colab models, first disc model)


Evaluation limitations
======================

The original cleaned-v4 cross-validation uses previously trained
weights and reuses held-out folds for training-time validation.
Its scores are historical internal validation results.

The present/04_cross_validation_5class.ipynb notebook evaluates
a separate patient-grouped ensemble training recipe.

The experimental glaucoma specialist failed its acceptance gate
and is disabled in the serving API.

See ../MODEL_EVALUATION.md for detailed results and limitations.
