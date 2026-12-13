import { useEffect, useRef, useState, type ReactElement } from "react";
import { ExternalLink, Coffee, GitPullRequest, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { PillButton, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger, Slab } from "@/components/kit";

interface SupportDialogProps {
  trigger: ReactElement;
}

export function SupportDialog({ trigger }: SupportDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-[600px] p-0" initialFocus="content">
        <DialogHeader className="p-6 pb-0">
          <DialogTitle>{t("settings.support.supportAutoSubs")}</DialogTitle>
          <DialogDescription>
            Choose how you'd like to support AutoSubs development.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 pt-2">
          <Slab className="flex flex-col gap-3 p-4 sm:col-span-2 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted">
                <GitPullRequest size={18} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h3 className="font-semibold">{t("settings.support.contributeTitle")}</h3>
                <p className="text-sm text-muted-foreground">
                  {t("settings.support.contributeDescription")}
                </p>
              </div>
            </div>
            <PillButton
              size="sm"
              className="shrink-0 self-start sm:self-auto"
              render={<a href="https://github.com/tmoroney/auto-subs/blob/main/CONTRIBUTING.md" target="_blank" rel="noopener noreferrer" />}
            >
              {t("settings.support.contributeGuide")}
              <ExternalLink size={14} aria-hidden="true" />
            </PillButton>
          </Slab>

          {/* Buy Me a Coffee Card */}
          <Slab
            tone="flat"
            className="flex h-full flex-col border-2 border-yellow-400/20 bg-gradient-to-b from-yellow-400/[0.08] via-transparent to-transparent"
          >
            <div className="flex h-full flex-col items-center justify-between gap-6 p-6 text-center">
              <div className="flex flex-1 flex-col items-center justify-center gap-3">
                <div className="flex size-12 items-center justify-center rounded-full border border-yellow-400/30 bg-yellow-400/10 text-yellow-600 dark:text-yellow-400">
                  <Coffee className="size-6" aria-hidden="true" />
                </div>
                <h3 className="text-lg font-semibold tracking-tight">Buy me a coffee?</h3>
                <p className="max-w-[28ch] text-sm leading-relaxed text-muted-foreground">
                  If AutoSubs has saved you time, consider buying me a coffee to support the project!
                </p>
              </div>

              <PillButton size="lg"
                render={<a href="https://buymeacoffee.com/tmoroney" target="_blank" rel="noopener noreferrer" />}
                className="w-full border-0 bg-[#FFDD00] font-semibold text-black hover:bg-[#FFDD00]/90"
              >
                <Coffee className="size-4" aria-hidden="true" />
                Donate
              </PillButton>
            </div>
          </Slab>

          {/* SubSlate Promo Card */}
          <SubSlatePromoCard />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SubSlatePromoCard() {
  const l1 = useRef<SVGGElement | null>(null);
  const l2 = useRef<SVGGElement | null>(null);
  const l3 = useRef<SVGGElement | null>(null);
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const layers = [
      { el: l1.current, duration: 120, dir: 1 },
      { el: l2.current, duration: 150, dir: -1 },
      { el: l3.current, duration: 200, dir: 1 },
    ];
    const angles = [0, 0, 0];
    let prev: number | null = null;
    let raf = 0;
    const tick = (now: number) => {
      if (prev !== null) {
        const dt = (now - prev) / 1000;
        for (let i = 0; i < layers.length; i++) {
          const l = layers[i];
          if (!l.el) continue;
          angles[i] += (360 / l.duration) * l.dir * dt;
          l.el.setAttribute("transform", `rotate(${angles[i]})`);
        }
      }
      prev = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const v = email.trim();
    if (!v.includes("@") || !v.includes(".")) {
      setStatus("error");
      setMessage("Please enter a valid email");
      return;
    }
    setStatus("loading");
    fetch(
      "https://docs.google.com/forms/d/e/1FAIpQLSefcKNTH_SydBfuDYCFE7jax3ScBx17E-vZwZTRdXTHMMdIgA/formResponse",
      {
        method: "POST",
        mode: "no-cors",
        body: new URLSearchParams({ emailAddress: v }),
      },
    ).finally(() => {
      setStatus("success");
      setMessage("Thanks! We'll keep you posted.");
      setEmail("");
    });
  };

  return (
    <>
      <style>{subSlateStyles}</style>
      <div className="ss-promo-card group">
        <div className="ss-promo-inner">
          <div className="ss-bg-dots" />

          <div className="ss-brand-row">
            <div className="ss-brand">SubSlate</div>
            <div className="ss-tagline">Craft your story, effortlessly.</div>
          </div>

          <div className="ss-art-wrap">
            <svg className="ss-art" viewBox="-200 -200 400 400" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <mask id="ss-promo-dots-mask">
                  <rect x="-200" y="-200" width="400" height="400" fill="black" />
                  <g ref={l1} className="ss-layer ss-layer-1">
                    {[0, 60, 120, 180, 240, 300].map((a) => (
                      <circle key={a} cy="0" fill="white" transform={`rotate(${a})`} />
                    ))}
                  </g>
                  <g ref={l2} className="ss-layer ss-layer-2">
                    {Array.from({ length: 12 }, (_, i) => i * 30).map((a) => (
                      <circle key={a} cy="0" fill="white" transform={`rotate(${a})`} />
                    ))}
                  </g>
                  <g ref={l3} className="ss-layer ss-layer-3">
                    {Array.from({ length: 18 }, (_, i) => i * 20).map((a) => (
                      <circle key={a} cy="0" fill="white" transform={`rotate(${a})`} />
                    ))}
                  </g>
                </mask>
              </defs>
              <image
                href="/bg.webp"
                x="-200"
                y="-200"
                width="400"
                height="400"
                preserveAspectRatio="xMidYMid slice"
                mask="url(#ss-promo-dots-mask)"
              />
            </svg>
          </div>

          <form className="ss-form" onSubmit={submit}>
            {message && (
              <div className={`ss-msg ss-msg-${status}`}>{message}</div>
            )}
            <input
              className="ss-input"
              type="email"
              placeholder="Your email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <button className="ss-button" type="submit" disabled={status === "loading"}>
              {status === "loading" ? <Loader2 className="animate-spin size-4" /> : "Notify Me"}
            </button>
          </form>

          <a className="ss-link" href="https://subslate.app" target="_blank" rel="noopener noreferrer">
            subslate.app <ExternalLink className="size-2 inline" />
          </a>
        </div>
      </div>
    </>
  );
}

const subSlateStyles = `
@import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap');

.ss-promo-card {
  height: 100%;
  width: 100%;
  border-radius: var(--radius-slab);
  overflow: hidden;
  font-family: "Plus Jakarta Sans", sans-serif;
  transition: opacity 0.3s ease;
  border: 2px solid rgba(0, 0, 0, 0.15);
}

.dark .ss-promo-card {
  border-color: rgba(255, 255, 255, 0.2);
}

.ss-promo-inner {
  position: relative;
  width: 100%; height: 100%;
  border-radius: calc(var(--radius-slab) - 2px);
  background: #fff;
  overflow: hidden;
  display: flex; flex-direction: column;
  padding: 20px 16px 16px;
}

.ss-bg-dots {
  position: absolute; inset: 0;
  background-color: #fff;
  background-image: radial-gradient(circle, rgba(209,213,219,0.4) 1.2px, transparent 1.2px);
  background-size: 16px 16px;
  pointer-events: none;
}

.ss-brand-row {
  position: relative; z-index: 2;
  display: flex; flex-direction: column; gap: 2px;
  text-align: center;
}

.ss-brand {
  font-weight: 800;
  font-size: 1.8rem;
  letter-spacing: -0.04em;
  color: #000;
  line-height: 1;
  text-shadow: 2px 0 5px #fff, -2px 0 5px #fff, 0 2px 5px #fff, 0 -2px 5px #fff;
}
.ss-creator {
  font-size: 0.7rem;
  font-weight: 500;
  color: rgba(0,0,0,0.6);
  text-shadow: 1px 0 3px #fff, -1px 0 3px #fff;
}

.ss-art-wrap {
  position: relative; z-index: 2;
  flex: 1;
  display: flex; align-items: center; justify-content: center;
  margin: 8px 0;
}
.ss-art {
  --l1-radius: 20px; --l1-distance: 58px;
  --l2-radius: 14px; --l2-distance: 115px;
  --l3-radius: 8px; --l3-distance: 165px;
  width: 90%; height: 90%;
  overflow: visible;
}
.ss-layer { transform-origin: 0 0; }
.ss-layer circle { r: var(--radius); cx: var(--distance); }
.ss-layer-1 { --radius: var(--l1-radius); --distance: var(--l1-distance); }
.ss-layer-2 { --radius: var(--l2-radius); --distance: var(--l2-distance); }
.ss-layer-3 { --radius: var(--l3-radius); --distance: var(--l3-distance); }

.ss-tagline {
  font-size: 0.8rem;
  font-weight: 500;
  color: rgba(0,0,0,0.6);
  text-shadow: 1px 0 3px #fff, -1px 0 3px #fff;
  padding-top: 4px;
}

.ss-form {
  position: relative; z-index: 2;
  display: flex; align-items: center;
  width: 100%;
  background: rgba(0,0,0,0.92);
  border-radius: 999px;
  padding: 3px 3px 3px 12px;
  gap: 4px;
  margin-top: 16px;
}
.ss-input {
  flex: 1; min-width: 0;
  background: transparent; border: none; outline: none;
  color: #fff; font-family: inherit; font-size: 12px; font-weight: 500;
}
.ss-input::placeholder { color: rgba(255,255,255,0.5); }
.ss-button {
  background: #fff; color: #000; border: none;
  border-radius: 999px; padding: 6px 12px;
  font-family: inherit; font-size: 11px; font-weight: 700;
  cursor: pointer; white-space: nowrap;
  transition: opacity 0.2s ease;
}
.ss-button:hover:not(:disabled) { opacity: 0.85; }

.ss-spinner {
  width: 10px; height: 10px;
  border: 2px solid rgba(0,0,0,0.3);
  border-top-color: #000;
  border-radius: 50%;
  animation: ss-spin 0.7s linear infinite;
}

.ss-msg {
  position: absolute;
  bottom: calc(100% + 4px);
  left: 50%; transform: translateX(-50%);
  font-size: 10px; font-weight: 700;
  padding: 4px 8px; border-radius: 999px;
  background: #fff;
  box-shadow: 0 2px 8px rgba(0,0,0,0.12);
  white-space: nowrap;
}
.ss-msg-success { color: #16a34a; }
.ss-msg-error { color: #dc2626; }

.ss-link {
  position: relative; z-index: 2;
  margin-top: 6px;
  text-align: center;
  font-size: 10px;
  color: rgba(0,0,0,0.5);
  text-decoration: none;
  font-weight: 600;
}
.ss-link:hover { color: #000; }

@keyframes ss-spin { to { transform: rotate(360deg); } }
`;
