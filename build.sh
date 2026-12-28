#!/bin/sh
# Builds the voice test page: engines come from npm, voices from the public releases of sherpa-onnx
set -e
command -v bzip2 >/dev/null || dnf install -y -q bzip2 || yum install -y -q bzip2
OUT=public; rm -rf $OUT; mkdir -p $OUT/lib $OUT/v
npm i --no-save --silent onnxruntime-web@1.31.1 @diffusionstudio/piper-wasm@1.0.0 @breezystack/lamejs@1.2.7
N=node_modules
cp $N/onnxruntime-web/dist/ort.wasm.min.mjs $N/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm $N/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs $OUT/lib/
cp $N/@breezystack/lamejs/dist/lamejs.js $OUT/lib/
node phon.mjs $N/@diffusionstudio/piper-wasm/build $OUT/lib
B=https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models; T=${CACHE:-tmp}; mkdir -p $T
get() { [ -d "$T/$1" ] || curl -sfL --retry 3 "$B/$1.tar.bz2" | tar xj -C "$T"; }
for v in cadu-medium faber-medium jeff-medium edresson-low miro-high dii-high; do
  get vits-piper-pt_BR-$v-int8; mkdir -p $OUT/v/$v; cp $T/vits-piper-pt_BR-$v-int8/pt_BR-$v.onnx $OUT/v/$v/model.onnx; cp $T/vits-piper-pt_BR-$v-int8/pt_BR-$v.onnx.json $OUT/v/$v/config.json
  cp $T/vits-piper-pt_BR-$v-int8/MODEL_CARD $T/vits-piper-pt_BR-$v-int8/README.md $OUT/v/$v/ 2>/dev/null || true
done
get vits-piper-pt_BR-faber-medium; mkdir -p $OUT/v/faber-full; cp $T/vits-piper-pt_BR-faber-medium/pt_BR-faber-medium.onnx $OUT/v/faber-full/model.onnx; cp $OUT/v/faber-medium/config.json $OUT/v/faber-full/
K=kokoro-int8-multi-lang-v1_0; get $K; mkdir -p $OUT/v/kokoro; cp $T/$K/model.int8.onnx $OUT/v/kokoro/model.onnx; cp $T/$K/tokens.txt $T/$K/LICENSE $OUT/v/kokoro/
# only the three Brazilian voices: numbers 42, 43 and 44, each with 510 x 256 numbers of 4 bytes
dd if=$T/$K/voices.bin of=$OUT/v/kokoro/voices.bin bs=522240 skip=42 count=3 2>/dev/null
S=sherpa-onnx-supertonic-3-tts-int8-2026-05-11; get $S; mkdir -p $OUT/v/supertonic
for f in duration_predictor text_encoder vector_estimator vocoder; do cp $T/$S/$f.int8.onnx $OUT/v/supertonic/$f.onnx; done; cp $T/$S/unicode_indexer.bin $T/$S/voice.bin $T/$S/LICENSE $OUT/v/supertonic/
cp index.html page.js worker.js antigo.html antigo.js $OUT/; [ -d samples ] && cp -r samples $OUT/ || true
find $OUT -type f -size +100k -exec ls -la {} +
