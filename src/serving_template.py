import os, subprocess, sys, time, urllib.request, json, glob
def sh(cmd):
    print("+", cmd, flush=True)
    r = subprocess.run(cmd, shell=True)
    print("exit", r.returncode, flush=True)
    return r
os.chdir("/kaggle/working")
t0 = time.time()
# cached prebuilt llama-server from attached dataset
cands = glob.glob("/kaggle/input/**/llama-server", recursive=True)
print("cache candidates", cands, flush=True)
if not cands:
    print("NO CACHE DATASET", flush=True); sys.exit(1)
src = os.path.dirname(cands[0])
sh(f"mkdir -p bin && cp -a {src}/. bin/ && chmod +x bin/llama-server && cd bin && for f in *.so.*.*.*; do base=$(echo $f | sed 's/\\.so\\..*/.so/'); major=$(echo $f | sed -E 's/(\\.so\\.[0-9]+).*/\\1/'); ln -sf $f $base; ln -sf $f $major; done; ls -lh llama-server libggml-cuda.so*")
sh("curl -sL -o model.gguf https://huggingface.co/Kujirachan/Loyal-6GB-CHiPS-Abliterated-GGUF/resolve/main/loyal-6gb-CHiPS-Abliterated-Q8_0-edits.gguf && ls -lh model.gguf")
sh("curl -sL -o cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 && chmod +x cloudflared")
import subprocess as _sp
_cuda = _sp.run("find /usr -name 'libcuda.so.1' 2>/dev/null | head -1", shell=True, capture_output=True, text=True).stdout.strip()
print("libcuda at", _cuda, flush=True)
env = dict(os.environ, LD_LIBRARY_PATH="/kaggle/working/bin" + (":" + os.path.dirname(_cuda) if _cuda else ""))
srv = subprocess.Popen(["/kaggle/working/bin/llama-server",
    "-m","/kaggle/working/model.gguf","--host","127.0.0.1","--port","8080",
    "-ngl","99","-fa","on","--jinja","-c","262144","--parallel","1",
    "--batch-size","4096","--ubatch-size","1024",
    "--cache-type-k","q8_0","--cache-type-v","q8_0","--threads","4",
    "--split-mode","layer","--tensor-split","1,1","--ctx-checkpoints","0",
    "--temp","1.0","--top-p","0.95","--top-k","20","--min-p","0","--presence-penalty","1.5",
    "--api-key","__API_KEY__","--alias","loyal-6gb-chips-abliterated","--slots","--metrics"],
    stdout=open("llama-server.log","w"), stderr=subprocess.STDOUT, env=env)
print("llama-server pid", srv.pid, flush=True)
for i in range(60):
    time.sleep(5)
    try:
        with urllib.request.urlopen("http://127.0.0.1:8080/health", timeout=5) as resp:
            print("health", resp.status, "after", int(time.time()-t0), "s", flush=True); break
    except Exception:
        if srv.poll() is not None:
            print("SERVER DIED", srv.returncode, flush=True)
            print(open("llama-server.log").read()[-4000:], flush=True); sys.exit(1)
else:
    print("HEALTH TIMEOUT", flush=True); print(open("llama-server.log").read()[-4000:], flush=True); sys.exit(1)
tun = subprocess.Popen(["/kaggle/working/cloudflared","tunnel","--no-autoupdate","run","--token","__TUNNEL_TOKEN__"],
    stdout=open("cloudflared.log","w"), stderr=subprocess.STDOUT)
print("READY cold_start_s=", int(time.time()-t0), flush=True)
IDLE_LIMIT = __IDLE_SECONDS__
last_active = time.time()
last_log_size = 0
while True:
    time.sleep(30)
    busy = False
    try:
        req = urllib.request.Request("http://127.0.0.1:8080/slots",
                                     headers={"Authorization": "Bearer __API_KEY__"})
        with urllib.request.urlopen(req, timeout=5) as resp:
            slots = json.loads(resp.read())
            busy = any(s.get("is_processing") for s in slots)
            n_past = max([s.get("n_past", 0) for s in slots] or [0])
            if n_past != last_log_size:
                busy = True
                last_log_size = n_past
    except Exception as e:
        print("slots check failed", e, flush=True)
    if busy:
        last_active = time.time()
    idle = int(time.time() - last_active)
    if idle % 300 < 30:
        print("idle_s", idle, "busy", busy, flush=True)
    if srv.poll() is not None or tun.poll() is not None:
        print("PROCESS DIED srv", srv.poll(), "tun", tun.poll(), flush=True)
        print(open("llama-server.log").read()[-3000:], flush=True); sys.exit(1)
    if idle >= IDLE_LIMIT:
        print("IDLE SHUTDOWN after", idle, "s", flush=True)
        srv.terminate(); tun.terminate()
        sys.exit(0)
