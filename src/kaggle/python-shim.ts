export function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function pyString(value: string): string {
  return JSON.stringify(value);
}

export function wrapRuntimeForKaggle(
  runtimeJs: string,
  options: {
    filename: string;
    env?: Record<string, string>;
  },
): string {
  const encoded = base64Utf8(runtimeJs);
  const lines = [
    "import base64, os, pathlib, shutil, subprocess, sys",
    `RUNTIME = base64.b64decode(${pyString(encoded)}).decode("utf-8")`,
    `runtime_path = pathlib.Path("/kaggle/working/${options.filename}")`,
    "runtime_path.write_text(RUNTIME, encoding='utf-8')",
    "node = shutil.which('node') or shutil.which('nodejs')",
    "if not node:",
    "    print('NO NODE RUNTIME FOUND', flush=True); sys.exit(1)",
    "env = dict(os.environ)",
  ];
  for (const [key, value] of Object.entries(options.env || {})) {
    lines.push(`env[${pyString(key)}] = ${pyString(value)}`);
  }
  lines.push("sys.exit(subprocess.call([node, str(runtime_path)], env=env))");
  return `${lines.join("\n")}\n`;
}
