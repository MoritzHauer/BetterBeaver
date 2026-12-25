# From LiteRT-LM

[LiteRT-LM](https://github.com/google-ai-edge/LiteRT-LM) by Google, licensed under Apache-2.0 (`LICENSE`), runs the AI models that the app downloads.

- `LICENSE` is published next to the engine's files (`apps/web/vite.config.ts`).
- `test-model.litertlm` is `runtime/testdata/test_lm_tflite_weights.litertlm` from that repository (commit `fc17a81`), unchanged. It is a real model of 1 MB that writes nonsense, for the browser test. The app never ships it.
