import { spawnSync } from "node:child_process";

function sh(cmd: string): void {
  console.log("+", cmd);
  const r = spawnSync(cmd, { shell: true, stdio: "inherit" });
  if (r.status !== 0) {
    console.log("FAILED", r.status);
    process.exit(r.status ?? 1);
  }
}

process.chdir("/kaggle/working");
// Patched llama.cpp for the Loyal model. For a standard GGUF model,
// clone stock llama.cpp and skip the patch step.
sh("git clone https://github.com/ggml-org/llama.cpp");
process.chdir("llama.cpp");
sh("git checkout 1f1e6cb26a478c772d8d1c1d456f62ecd1a3be6c");
sh(
  "curl -sL -o /tmp/patch.diff https://huggingface.co/LoyalAI/loyal-6gb/resolve/main/runtime/llama-cpp-explicit-post.patch && git apply /tmp/patch.diff",
);
// Kaggle CUDA fix: stubs dir is empty, point CMake at the real libcuda.
sh(
  "LIBCUDA=$(find /usr -name 'libcuda.so.1' | head -1); echo libcuda=$LIBCUDA; mkdir -p /kaggle/working/stubs; ln -sf $LIBCUDA /kaggle/working/stubs/libcuda.so",
);
sh(
  "cmake -B build -G Ninja -DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=75 -DCMAKE_LIBRARY_PATH=/kaggle/working/stubs -DCUDA_DRIVER_LIBRARY=/kaggle/working/stubs/libcuda.so",
);
sh("cmake --build build --target llama-server -j4");
sh(
  "mkdir -p /kaggle/working/cache && cp build/bin/llama-server /kaggle/working/cache/ && cp build/bin/*.so* /kaggle/working/cache/ 2>/dev/null; ls -lh /kaggle/working/cache",
);
sh(
  "cd /kaggle/working/cache && tar -czf /kaggle/working/llama-server-cache.tar.gz . && ls -lh /kaggle/working/llama-server-cache.tar.gz",
);
console.log("BUILD DONE");
