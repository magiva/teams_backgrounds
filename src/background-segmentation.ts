import { ImageSegmenter } from "@mediapipe/tasks-vision";
import type { WasmFileset } from "@mediapipe/tasks-vision";
import wasmBinaryPath from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";
import wasmLoaderPath from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import onnxJsepBinaryPath from "onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm?url";
import onnxJsepLoaderPath from "onnxruntime-web/ort-wasm-simd-threaded.jsep.mjs?url";
import selfieSegmenterModel from "./assets/selfie_segmenter.tflite?url";
import ppHumanSegModel from "./assets/models/pphumanseg.onnx?url";
import modNetModel from "./assets/models/modnet.onnx?url";

export type SegmentationModel = "mediapipe" | "pphumanseg" | "modnet";

export interface SegmentationMask {
  width: number;
  height: number;
  values: Float32Array;
}

export interface BackgroundSegmenter {
  segment(video: HTMLVideoElement, timestamp: number): Promise<SegmentationMask>;
  close(): Promise<void>;
}

interface ModelOutput {
  readonly dims: readonly number[];
  getData(): Promise<unknown>;
  dispose(): void;
}

const visionFileset: WasmFileset = { wasmLoaderPath, wasmBinaryPath };
const inferenceCanvas = document.createElement("canvas");
const inferenceContext = inferenceCanvas.getContext("2d", { willReadFrequently: true });

async function createMediaPipeSegmenter(delegate: "GPU" | "CPU"): Promise<ImageSegmenter> {
  return ImageSegmenter.createFromOptions(visionFileset, {
    baseOptions: {
      modelAssetPath: selfieSegmenterModel,
      delegate,
    },
    runningMode: "VIDEO",
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  });
}

async function loadMediaPipeSegmenter(onStatus: (message: string) => void): Promise<ImageSegmenter> {
  try {
    return await createMediaPipeSegmenter("GPU");
  } catch (gpuError) {
    onStatus("GPU acceleration is unavailable; trying CPU segmentation…");
    try {
      return await createMediaPipeSegmenter("CPU");
    } catch (cpuError) {
      throw new Error(
        `MediaPipe could not start on GPU (${String(gpuError)}) or CPU (${String(cpuError)}).`,
      );
    }
  }
}

async function loadOnnxSession(modelUrl: string, onStatus: (message: string) => void) {
  const runtime = await import("onnxruntime-web/webgpu");
  runtime.env.wasm.wasmPaths = {
    wasm: onnxJsepBinaryPath,
    mjs: onnxJsepLoaderPath,
  };
  runtime.env.wasm.numThreads = 1;
  const options = { graphOptimizationLevel: "all" as const };

  try {
    return await runtime.InferenceSession.create(modelUrl, {
      ...options,
      executionProviders: ["webgpu", "wasm"],
    });
  } catch (gpuError) {
    onStatus("WebGPU is unavailable for this model; trying the local CPU runtime…");
    try {
      return await runtime.InferenceSession.create(modelUrl, {
        ...options,
        executionProviders: ["wasm"],
      });
    } catch (cpuError) {
      throw new Error(
        `The model could not start on WebGPU (${String(gpuError)}) or CPU (${String(cpuError)}).`,
      );
    }
  }
}

function resizeInput(video: HTMLVideoElement, width: number, height: number): Float32Array {
  if (!inferenceContext) {
    throw new Error("Could not create the local model input canvas.");
  }
  inferenceCanvas.width = width;
  inferenceCanvas.height = height;
  inferenceContext.imageSmoothingEnabled = true;
  inferenceContext.drawImage(video, 0, 0, width, height);
  const pixels = inferenceContext.getImageData(0, 0, width, height).data;
  const planeSize = width * height;
  const input = new Float32Array(planeSize * 3);
  for (let index = 0; index < planeSize; index += 1) {
    const pixel = index * 4;
    input[index] = pixels[pixel] / 127.5 - 1;
    input[planeSize + index] = pixels[pixel + 1] / 127.5 - 1;
    input[planeSize * 2 + index] = pixels[pixel + 2] / 127.5 - 1;
  }
  return input;
}

function modNetInputSize(width: number, height: number) {
  let inputWidth = width;
  let inputHeight = height;
  const referenceSize = 512;
  if (Math.max(height, width) < referenceSize || Math.min(height, width) > referenceSize) {
    if (width >= height) {
      inputHeight = referenceSize;
      inputWidth = Math.floor((width / height) * referenceSize);
    } else {
      inputWidth = referenceSize;
      inputHeight = Math.floor((height / width) * referenceSize);
    }
  }
  inputWidth -= inputWidth % 32;
  inputHeight -= inputHeight % 32;
  if (inputWidth < 32 || inputHeight < 32) {
    throw new Error("The selected camera resolution is too small for MODNet.");
  }
  return { width: inputWidth, height: inputHeight };
}

async function readOutput(output: ModelOutput): Promise<Float32Array> {
  const data = await output.getData();
  if (!(data instanceof Float32Array)) {
    throw new Error("The segmentation model returned an unsupported output type.");
  }
  return data;
}

export async function createBackgroundSegmenter(
  model: SegmentationModel,
  onStatus: (message: string) => void,
): Promise<BackgroundSegmenter> {
  if (model === "mediapipe") {
    const segmenter = await loadMediaPipeSegmenter(onStatus);
    return {
      segment(video, timestamp) {
        return new Promise((resolve, reject) => {
          try {
            segmenter.segmentForVideo(video, timestamp, (result) => {
              const mask = result.confidenceMasks?.[0];
              if (!mask) {
                reject(new Error("MediaPipe did not return a person mask."));
                return;
              }
              resolve({
                width: mask.width,
                height: mask.height,
                values: new Float32Array(mask.getAsFloat32Array()),
              });
            });
          } catch (error) {
            reject(error);
          }
        });
      },
      async close() {
        segmenter.close();
      },
    };
  }

  const modelUrl = model === "pphumanseg" ? ppHumanSegModel : modNetModel;
  const session = await loadOnnxSession(modelUrl, onStatus);
  const runtime = await import("onnxruntime-web/webgpu");
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  if (!inputName || !outputName) {
    await session.release();
    throw new Error("The ONNX model does not expose an input and output tensor.");
  }

  return {
    async segment(video) {
      const inputSize = model === "pphumanseg"
        ? { width: 192, height: 192 }
        : modNetInputSize(video.videoWidth, video.videoHeight);
      const input = new runtime.Tensor(
        "float32",
        resizeInput(video, inputSize.width, inputSize.height),
        [1, 3, inputSize.height, inputSize.width],
      );
      let output: Awaited<ReturnType<typeof session.run>>[string] | undefined;
      try {
        const outputs = await session.run({ [inputName]: input });
        output = outputs[outputName];
        if (!output) {
          throw new Error(`The ONNX model did not return its expected output '${outputName}'.`);
        }
        const values = await readOutput(output);
        const dimensions = output.dims;
        const height = dimensions[dimensions.length - 2];
        const width = dimensions[dimensions.length - 1];
        if (!height || !width) {
          throw new Error("The ONNX model returned an invalid mask size.");
        }

        if (model === "modnet") {
          if (values.length !== width * height) {
            throw new Error("MODNet returned an unsupported matte shape.");
          }
          return {
            width,
            height,
            values: Float32Array.from(values, (value) => Math.max(0, Math.min(1, value))),
          };
        }

        const classCount = dimensions[1];
        const planeSize = width * height;
        if (dimensions.length !== 4 || classCount !== 2 || values.length !== classCount * planeSize) {
          throw new Error("PP-HumanSeg returned an unsupported segmentation shape.");
        }
        const probabilities = new Float32Array(planeSize);
        for (let index = 0; index < planeSize; index += 1) {
          const background = values[index];
          const person = values[planeSize + index];
          const max = Math.max(background, person);
          const backgroundScore = Math.exp(background - max);
          const personScore = Math.exp(person - max);
          probabilities[index] = personScore / (backgroundScore + personScore);
        }
        return { width, height, values: probabilities };
      } finally {
        input.dispose();
        output?.dispose();
      }
    },
    async close() {
      await session.release();
    },
  };
}
