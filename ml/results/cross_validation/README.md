# Cross-validation results

These CSVs were reconstructed from the saved outputs of the [executed Colab notebook](../../notebooks/14_cross_validate_deepsight_cleaned_v4_colab_run.ipynb), not from a new training run. Per-fold scores are transcribed to six decimal places; summary values are as printed by the notebook (three decimal places, sample standard deviation).

The notebook uses stratified five-fold cross-validation, oversampling training rows and fitting a model per fold. The held-out fold is also used for early stopping and checkpoint selection, so these scores are internal validation estimates, not independent test or clinical validation results. The clinic model was not changed.


## Additional methodological limitations

Each fold starts from previously trained cleaned-v3 weights.
Prior training may overlap with evaluation images.

Image-level stratification does not guarantee patient independence.

These historical results must not be interpreted as independent
generalisation estimates or verified API performance.

See [Model Evaluation and Limitations](../../MODEL_EVALUATION.md).
