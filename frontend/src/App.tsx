
import { useEffect, useState } from "react";
import {
  Aperture, ImagePlus, Layers3, Settings2, Images, Sparkles,
  Cpu, CheckCircle2, AlertCircle, FolderOpen, Download,
  ExternalLink, RefreshCw
} from "lucide-react";

const API = "http://127.0.0.1:8000";

type Status = {
  connected: boolean;
  url?: string;
  error?: string;
};

type GeneratedImage = {
  filename: string;
  image_url: string;
};

export default function App() {
  const [prompt, setPrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState(
    "blurry, low quality, distorted, watermark, text, artifacts"
  );
  const [workflow, setWorkflow] = useState("");
  const [workflows, setWorkflows] = useState<string[]>([]);
  const [backendOk, setBackendOk] = useState(false);
  const [comfy, setComfy] = useState<Status>({ connected: false });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Connect ComfyUI to begin generating.");
  const [history, setHistory] = useState<string[]>([]);
  const [imageUrl, setImageUrl] = useState("");
  const [imageName, setImageName] = useState("");

  async function refresh() {
    try {
      const health = await fetch(`${API}/api/health`);
      if (!health.ok) throw new Error("Backend unavailable");
      setBackendOk(true);

      const status = await fetch(`${API}/api/comfy/status`).then(r => r.json());
      setComfy(status);

      const data = await fetch(`${API}/api/workflows`).then(r => r.json());
      setWorkflows(data.workflows ?? []);

      if (!workflow && data.workflows?.length) {
        setWorkflow(data.workflows[0]);
      }
    } catch {
      setBackendOk(false);
      setComfy({ connected: false, error: "Local backend is not running." });
    }
  }

  useEffect(() => {
    refresh();
    const id = window.setInterval(refresh, 8000);
    return () => window.clearInterval(id);
  }, []);

  async function generate() {
    if (!prompt.trim() || !workflow || busy) return;

    setBusy(true);
    setImageUrl("");
    setImageName("");
    setMessage("Submitting your image to ComfyUI...");

    try {
      const response = await fetch(`${API}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workflow_name: workflow,
          prompt: prompt.trim(),
          negative_prompt: negativePrompt.trim()
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail ?? "Generation request failed.");
      }

      const promptId = data.prompt_id;

      if (!promptId) {
        throw new Error("The backend did not return a generation ID.");
      }

      setMessage("Image submitted. Waiting for generation...");

      for (let attempt = 0; attempt < 180; attempt++) {
        await new Promise(resolve => window.setTimeout(resolve, 2000));

        const statusResponse = await fetch(
          `${API}/api/generate/${promptId}`
        );

        if (!statusResponse.ok) {
          throw new Error("Could not retrieve generation status.");
        }

        const result = await statusResponse.json();

        if (result.status === "completed") {
          const firstImage: GeneratedImage | undefined = result.images?.[0];

          if (!firstImage?.image_url) {
            throw new Error("Generation completed, but no image was returned.");
          }

          setImageUrl(`${API}${firstImage.image_url}`);
          setImageName(firstImage.filename ?? "generated-image.png");
          setHistory(items => [prompt.trim(), ...items].slice(0, 8));
          setMessage("Your image has been generated successfully!");
          return;
        }

        if (result.status === "failed") {
          throw new Error(result.error ?? "Image generation failed.");
        }

        setMessage(`Generating your image... (${attempt + 1}/180)`);
      }

      throw new Error("Generation is taking too long. Check the ComfyUI terminal.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unknown error.");
    } finally {
      setBusy(false);
    }
  }

  function downloadImage() {
    if (!imageUrl) return;

    const link = document.createElement("a");
    link.href = imageUrl;
    link.download = imageName || "localai-image.png";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  function openImage() {
    if (imageUrl) window.open(imageUrl, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon"><Aperture size={21} /></div>
          <div><b>LOCALAI</b><span>STUDIO</span></div>
        </div>

        <div className="nav-label">WORKSPACE</div>
        <button className="nav active"><Sparkles size={17} /> Generate</button>
        <button className="nav" onClick={() => setMessage("Image editing is coming in a future update.")}>
          <ImagePlus size={17} /> Image Editor
        </button>
        <button className="nav" onClick={() => setMessage("Gallery is coming in a future update.")}>
          <Images size={17} /> Gallery
        </button>
        <button className="nav" onClick={() => setMessage("Model manager is coming in a future update.")}>
          <Layers3 size={17} /> Models & LoRAs
        </button>

        <div className="sidebar-bottom">
          <div className="nav-label">LOCAL ENGINE</div>
          <div className="engine-card">
            <div className="engine-line">
              <span className={`dot ${backendOk ? "good" : "bad"}`} />
              <span>Backend</span>
              <b>{backendOk ? "Online" : "Offline"}</b>
            </div>
            <div className="engine-line">
              <span className={`dot ${comfy.connected ? "good" : "bad"}`} />
              <span>ComfyUI</span>
              <b>{comfy.connected ? "Connected" : "Disconnected"}</b>
            </div>
          </div>
          <button className="nav" onClick={refresh}>
            <Settings2 size={17} /> Refresh status
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <span className="eyebrow">CREATIVE WORKSPACE</span>
            <h1>Image generation</h1>
          </div>
          <div className="top-status">
            <Cpu size={16} />
            <span>LOCAL INFERENCE</span>
            <span className="secure-dot" />
          </div>
        </header>

        <div className="content">
          <section className="intro">
            <div>
              <div className="eyebrow">CREATE SOMETHING EXTRAORDINARY</div>
              <h2>Your imagination,<br /><em>rendered locally.</em></h2>
              <p>Generate original images using models running on your own machine.</p>
            </div>
            <div className="intro-mark"><Aperture size={92} strokeWidth={0.7} /></div>
          </section>

          <div className="workspace-grid">
            <section className="panel prompt-panel">
              <div className="panel-heading">
                <div><span className="step">01</span><h3>Describe your image</h3></div>
                <span className="subtle">TEXT TO IMAGE</span>
              </div>

              <label className="field-label" htmlFor="prompt">POSITIVE PROMPT</label>
              <textarea
                id="prompt"
                value={prompt}
                onChange={e => setPrompt(e.target.value)}
                placeholder="Describe your subject, scene, atmosphere, lighting, camera angle and visual details..."
              />

              <div className="prompt-hint">
                <Sparkles size={14} />
                Describe what you want to see in your image.
              </div>

              <label className="field-label" htmlFor="negative-prompt">
                NEGATIVE PROMPT
              </label>
              <textarea
                id="negative-prompt"
                value={negativePrompt}
                onChange={e => setNegativePrompt(e.target.value)}
                placeholder="Describe what you want the model to avoid..."
              />

              <div className="prompt-hint">
                <AlertCircle size={14} />
                Describe unwanted elements, such as blur, distortion, bad anatomy or watermarks.
              </div>

              <div className="controls-row">
                <div className="control">
                  <label className="field-label" htmlFor="workflow">WORKFLOW</label>
                  <select
                    id="workflow"
                    value={workflow}
                    onChange={e => setWorkflow(e.target.value)}
                  >
                    <option value="">Select API workflow</option>
                    {workflows.map(w => <option key={w} value={w}>{w}</option>)}
                  </select>
                </div>
                <div className="control">
                  <label className="field-label">OUTPUT</label>
                  <div className="static-control">Defined by workflow</div>
                </div>
              </div>

              <button
                className="generate-btn"
                disabled={busy || !prompt.trim() || !workflow || !comfy.connected}
                onClick={generate}
              >
                {busy ? <RefreshCw size={18} className="spin" /> : <Sparkles size={18} />}
                {busy ? "Generating..." : "Generate image"}
                <span>→</span>
              </button>

              <div className="status-message">
                {comfy.connected ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
                {message}
              </div>
            </section>

            <section className="panel preview-panel">
              <div className="panel-heading">
                <div><span className="step">02</span><h3>Generation preview</h3></div>
                <span className="subtle">OUTPUT</span>
              </div>

              {imageUrl ? (
                <div className="generated-preview">
                  <img src={imageUrl} alt="Generated image" />
                  <div className="image-actions">
                    <button onClick={downloadImage}>
                      <Download size={16} /> Download
                    </button>
                    <button onClick={openImage}>
                      <ExternalLink size={16} /> Open image
                    </button>
                  </div>
                  <div className="preview-note">
                    <FolderOpen size={14} /> {imageName}
                  </div>
                </div>
              ) : (
                <div className="preview-empty">
                  <div className="preview-icon">
                    {busy ? <RefreshCw size={30} className="spin" /> : <ImagePlus size={30} />}
                  </div>
                  <b>{busy ? "Creating your image..." : "Your canvas is waiting"}</b>
                  <p>
                    {busy
                      ? "Your local AI engine is working. Your image will appear here when ready."
                      : "Generated images will appear here after generation."}
                  </p>
                  <span className="preview-note">
                    <FolderOpen size={14} /> Local output storage
                  </span>
                </div>
              )}
            </section>
          </div>

          <section className="bottom-row">
            <div className="panel mini-panel">
              <div className="panel-heading">
                <h3>Recent prompts</h3>
                <span className="subtle">{history.length} ITEMS</span>
              </div>
              {history.length ? history.map((item, i) => (
                <button className="history-item" key={i} onClick={() => setPrompt(item)}>
                  {item}
                </button>
              )) : <p className="muted">Your recent prompts will be listed here.</p>}
            </div>

            <div className="panel mini-panel">
              <div className="panel-heading">
                <h3>System connection</h3>
                <span className="subtle">LOCALHOST</span>
              </div>
              <div className="connection-row"><span>API endpoint</span><code>127.0.0.1:8000</code></div>
              <div className="connection-row"><span>ComfyUI endpoint</span><code>{comfy.url ?? "127.0.0.1:8188"}</code></div>
              <div className="connection-row"><span>Backend</span><b>{backendOk ? "Ready" : "Not detected"}</b></div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
