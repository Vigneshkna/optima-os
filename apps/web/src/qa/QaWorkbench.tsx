import { useEffect, useMemo, useRef, useState } from 'react';
import { DayStrip } from '../components/DayStrip.tsx';
import { HomeHubView } from '../components/HomeHubView.tsx';
import { NodeDetailDrawer } from '../components/NodeDetailDrawer.tsx';
import { NodeGraphCanvas } from '../components/NodeGraphCanvas.tsx';
import { OptimaMark, StatusSquircle } from '../components/OptimaMark.tsx';
import { PulseJournalView } from '../components/PulseJournalView.tsx';
import { QuickCaptureDrawer } from '../components/QuickCaptureDrawer.tsx';
import { SettingsDrawer } from '../components/SettingsDrawer.tsx';
import { SpeakerRenameModal } from '../components/SpeakerRenameModal.tsx';
import type { AppSettings } from '../types.ts';
import {
  buildQaDataset,
  QA_SAMPLE_SHA256,
  QA_STRESS_STATES,
  type QaStressState,
} from './qa-fixtures.ts';
import { QaRulerOverlay } from './QaRulerOverlay.tsx';

export function QaWorkbench() {
  const [stress, setStress] = useState<QaStressState>('default');
  const [rulerOn, setRulerOn] = useState(false);
  const [selectedDayIndex, setSelectedDayIndex] = useState(4);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [overlayInspectorOpen, setOverlayInspectorOpen] = useState(false);
  const [speakerModalOpen, setSpeakerModalOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sampleInput, setSampleInput] = useState('');
  const [viewportInfo, setViewportInfo] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: window.devicePixelRatio,
  }));
  const focusTargetRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const onResize = () => {
      setViewportInfo({
        width: window.innerWidth,
        height: window.innerHeight,
        dpr: window.devicePixelRatio,
      });
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, []);

  useEffect(() => {
    if (stress === 'focus') {
      focusTargetRef.current?.focus();
    }
  }, [stress]);

  const dataset = useMemo(() => buildQaDataset(stress), [stress]);

  const activeInspectorNode = useMemo(() => {
    if (selectedNodeId) {
      const found = dataset.nodes.find((n) => n.id === selectedNodeId);
      if (found) return found;
    }
    return dataset.inspectorNode;
  }, [dataset.inspectorNode, dataset.nodes, selectedNodeId]);

  const qaSettings: AppSettings = useMemo(
    () => ({
      apiBaseUrl:
        stress === 'long'
          ? `https://api.optima.example.com/${QA_SAMPLE_SHA256}`
          : 'https://api.optima.local',
      bearerToken: stress === 'locked' ? 'optima_scoped_standard_only_token' : '',
    }),
    [stress],
  );

  const kpis = useMemo(
    () => [
      {
        label: 'OPEN TASKS',
        value: stress === 'empty' ? '0' : stress === 'long' ? '12,480' : '4',
        cardClass: 'card-green',
      },
      {
        label: 'MEETINGS',
        value: stress === 'empty' ? '0' : stress === 'long' ? '9,312' : '2',
        cardClass: '',
      },
      {
        label: 'ACTIVE IDEAS',
        value: stress === 'empty' ? '0' : stress === 'long' ? '4,891' : '6',
        cardClass: 'card-blue',
      },
      {
        label: 'INGESTS / PROPOSALS',
        value: stress === 'loading' ? '...' : stress === 'error' ? 'ERR' : '3',
        cardClass: stress === 'error' ? 'card-red' : 'card-orange',
      },
    ],
    [stress],
  );

  return (
    <div data-testid="qa-workbench" className="min-h-dvh bg-nb-paper text-nb-black">
      <QaRulerOverlay active={rulerOn} />

      {/* Top QA Control Bar */}
      <header className="sticky top-0 z-30 border-b-4 border-nb-black bg-nb-white px-4 pb-3 safe-top">
        <div className="mx-auto max-w-6xl space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <OptimaMark size={28} />
              <div>
                <h1 className="text-base font-bold tracking-tight text-nb-black">
                  OPTIMA QA WORKBENCH
                </h1>
                <p className="font-mono text-xs font-bold text-nb-black">
                  {viewportInfo.width}×{viewportInfo.height}px · {viewportInfo.dpr}x DPR · DEV ONLY
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={rulerOn}
                data-testid="qa-ruler-toggle"
                onClick={() => {
                  setRulerOn((prev) => !prev);
                }}
                className={`button min-h-[44px] px-3.5 py-2 font-mono text-xs uppercase ${
                  rulerOn ? '' : 'button-primary'
                }`}
              >
                {rulerOn ? 'Ruler: ON' : 'Ruler: OFF'}
              </button>
              <a
                href="/"
                className="button button-primary inline-flex min-h-[44px] items-center px-3.5 py-2 font-mono text-xs uppercase"
              >
                App /
              </a>
            </div>
          </div>

          <div
            role="group"
            aria-label="QA stress states"
            className="flex flex-wrap items-center gap-2"
          >
            {QA_STRESS_STATES.map((item) => {
              const active = stress === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  data-testid={`qa-stress-${item.id}`}
                  onClick={() => {
                    setStress(item.id);
                    setSelectedNodeId(null);
                  }}
                  className={`nb-focus min-h-[44px] border-3 border-nb-black px-3 py-2 font-mono text-xs font-bold uppercase ${
                    active
                      ? 'bg-nb-black text-nb-white shadow-[3px_3px_0_#2196F3]'
                      : 'bg-nb-paper text-nb-black hover:bg-nb-yellow'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-4 pt-6 pb-16">
        {stress === 'error' && (
          <div
            role="alert"
            className="card card-red card-compact flex flex-wrap items-center justify-between gap-3 text-xs font-bold text-nb-black"
          >
            <span>
              Simulated API Error (502 Bad Gateway): Unable to verify SHA-256 or fetch live graph.
            </span>
            <button
              type="button"
              onClick={() => {
                setStress('default');
              }}
              className="button min-h-[44px] px-4 py-2 font-mono text-xs uppercase"
            >
              Retry
            </button>
          </div>
        )}

        {/* 1. Primitives */}
        <section aria-label="Primitives" className="card card-white space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b-4 border-nb-black pb-3">
            <h2 className="text-base font-bold uppercase">01 · Core Primitives</h2>
            <span className="tag text-xs">{stress}</span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              ref={focusTargetRef}
              type="button"
              className={`button min-h-[44px] px-4 py-2 text-xs uppercase ${
                stress === 'focus' ? 'outline-4 outline-offset-4 outline-nb-black' : ''
              }`}
            >
              {stress === 'loading' ? 'Syncing…' : '.button Default'}
            </button>
            <button
              type="button"
              className="button button-primary min-h-[44px] px-4 py-2 text-xs uppercase"
            >
              .button-primary
            </button>
            <button
              type="button"
              aria-label="Add item"
              className="button flex h-11 w-11 items-center justify-center p-0 text-2xl font-bold"
            >
              +
            </button>
            <button
              type="button"
              aria-label="Close sample"
              className="button button-primary flex h-11 w-11 items-center justify-center p-0 font-mono text-base font-bold"
            >
              ×
            </button>
            <StatusSquircle
              label={
                stress === 'loading'
                  ? 'SYNCING OUTBOX..'
                  : stress === 'error'
                    ? 'INGEST FAILED'
                    : 'VAULT UP TO DATE'
              }
              spinning={stress === 'loading'}
              tone={stress === 'error' ? 'warn' : 'lime'}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label
                htmlFor="qa-sample-input"
                className="block font-mono text-xs font-bold uppercase"
              >
                Monospace .input
              </label>
              <input
                id="qa-sample-input"
                type="text"
                value={stress === 'long' ? QA_SAMPLE_SHA256 : sampleInput}
                onChange={(e) => {
                  setSampleInput(e.target.value);
                }}
                placeholder="Type or inspect 16px mobile font-size…"
                className="input mt-1.5 w-full py-2.5 text-base md:text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 self-end pb-1">
              <span className="tag">.tag DEFAULT</span>
              <span className="tag bg-nb-black text-nb-white">SEALED · FINANCIAL</span>
              <span className="highlight font-mono text-xs font-bold">
                {stress === 'long' ? QA_SAMPLE_SHA256.slice(0, 24) : '.highlight CALLOUT'}
              </span>
            </div>
          </div>
        </section>

        {/* 2. 7-Day Strip */}
        <section aria-label="7-Day Strip" className="card card-white space-y-4 px-2 py-4 sm:p-6">
          <div className="flex items-center justify-between border-b-4 border-nb-black pb-3">
            <h2 className="text-base font-bold uppercase">02 · 7-Day day_node Strip</h2>
            <span className="tag text-xs">DAYSTRIP</span>
          </div>
          <DayStrip
            nodes={dataset.nodes}
            selectedDayIndex={selectedDayIndex}
            onSelectDay={setSelectedDayIndex}
          />
        </section>

        {/* 3. KPI Stat Tiles */}
        <section aria-label="KPI Stat Tiles" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold uppercase">03 · KPI Stat Tiles</h2>
            <span className="tag text-xs">4-UP GRID</span>
          </div>
          <div data-testid="qa-kpi-grid" className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            {kpis.map((item) => (
              <div key={item.label} className={`card card-compact ${item.cardClass}`}>
                <p className="text-3xl font-bold tracking-tight text-nb-black">{item.value}</p>
                <p className="mt-1 font-mono text-[11px] font-bold tracking-wider text-nb-black uppercase">
                  {item.label}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* 4. 4-Domain Home Hub Cards */}
        <section aria-label="Home Hub" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold uppercase">04 · 4-Domain Home Hub Cards</h2>
            <span className="tag text-xs">MOBILE HUB</span>
          </div>
          <div className="mx-auto max-w-md">
            <HomeHubView
              nodes={dataset.nodes}
              rewardPulse={stress === 'focus'}
              onOpenCapture={() => {
                setCaptureOpen(true);
              }}
              onOpenDomain={() => undefined}
              onSelectNode={(id) => {
                setSelectedNodeId(id);
              }}
            />
          </div>
        </section>

        {/* 5. Journal Ledger & Daily Pulse */}
        <section aria-label="Pulse and Journal" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold uppercase">05 · Daily Pulse &amp; Journal Ledger</h2>
            <span className="tag text-xs">LEDGER</span>
          </div>
          <PulseJournalView
            nodes={dataset.nodes}
            dashboard={dataset.dashboard}
            selectedNodeId={activeInspectorNode?.id ?? null}
            onSelectNode={(id) => {
              setSelectedNodeId(id);
            }}
          />
        </section>

        {/* 6. Custom @xyflow/react OptimaFlowNode (all node_type variants) & OptimaFlowEdge */}
        <section aria-label="Flow Graph Canvas" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold uppercase">
              06 · OptimaFlowNode (All 12 Variants) &amp; OptimaFlowEdge
            </h2>
            <span className="tag text-xs">@xyflow/react</span>
          </div>
          <NodeGraphCanvas
            nodes={dataset.nodes}
            edges={dataset.edges}
            selectedNodeId={activeInspectorNode?.id ?? null}
            onSelectNode={(id) => {
              setSelectedNodeId(id);
            }}
          />
        </section>

        {/* 7. Docked Node Inspector & Modal/Drawer Launchers */}
        <section aria-label="Drawers and Modals" className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="min-w-0 space-y-4 lg:col-span-5">
            <div className="card card-white space-y-4">
              <div className="border-b-4 border-nb-black pb-3">
                <h2 className="text-base font-bold uppercase">07 · Drawers &amp; Modals</h2>
                <p className="mt-1 text-xs text-nb-black">
                  Trigger each overlay modal/drawer to test focus traps, safe areas, and mobile 16px
                  inputs.
                </p>
              </div>
              <div className="flex flex-col gap-3">
                <button
                  type="button"
                  data-testid="qa-open-speaker-modal"
                  onClick={() => {
                    setSpeakerModalOpen(true);
                  }}
                  className="button min-h-[44px] w-full py-2.5 text-xs uppercase"
                >
                  Open 1-Tap Speaker Rename Modal
                </button>
                <button
                  type="button"
                  data-testid="qa-open-capture-drawer"
                  onClick={() => {
                    setCaptureOpen(true);
                  }}
                  className="button button-primary min-h-[44px] w-full py-2.5 text-xs uppercase"
                >
                  Open Quick Capture Drawer
                </button>
                <button
                  type="button"
                  data-testid="qa-open-settings-drawer"
                  onClick={() => {
                    setSettingsOpen(true);
                  }}
                  className="button min-h-[44px] w-full py-2.5 text-xs uppercase"
                >
                  Open Settings Drawer
                </button>
                <button
                  type="button"
                  data-testid="qa-open-overlay-inspector"
                  onClick={() => {
                    setOverlayInspectorOpen(true);
                  }}
                  className="button button-primary min-h-[44px] w-full py-2.5 text-xs uppercase"
                >
                  Open Mobile Overlay Inspector
                </button>
              </div>
            </div>
          </div>

          <div className="min-w-0 lg:col-span-7">
            <NodeDetailDrawer
              variant="docked"
              node={activeInspectorNode}
              allNodes={dataset.nodes}
              edges={dataset.edges}
              onClose={() => {
                setSelectedNodeId(null);
              }}
              onSelectNode={(id) => {
                setSelectedNodeId(id);
              }}
              onRequestSpeakerRename={() => {
                setSpeakerModalOpen(true);
              }}
            />
          </div>
        </section>
      </main>

      {overlayInspectorOpen && (
        <NodeDetailDrawer
          variant="overlay"
          node={activeInspectorNode ?? dataset.meetingNode}
          allNodes={dataset.nodes}
          edges={dataset.edges}
          onClose={() => {
            setOverlayInspectorOpen(false);
          }}
          onSelectNode={(id) => {
            setSelectedNodeId(id);
          }}
          onRequestSpeakerRename={() => {
            setOverlayInspectorOpen(false);
            setSpeakerModalOpen(true);
          }}
        />
      )}

      <SpeakerRenameModal
        meeting={speakerModalOpen ? dataset.meetingNode : null}
        speakerLabel={speakerModalOpen ? 'Speaker 1' : null}
        people={dataset.peopleNodes}
        onClose={() => {
          setSpeakerModalOpen(false);
        }}
        onSubmit={async () => {
          await Promise.resolve();
        }}
      />

      <QuickCaptureDrawer
        open={captureOpen}
        isPreviewMode={true}
        onClose={() => {
          setCaptureOpen(false);
        }}
        onSubmit={async () => {
          await Promise.resolve();
          return { actionsCount: 1 };
        }}
      />

      <SettingsDrawer
        key={`${stress}:${qaSettings.apiBaseUrl}`}
        open={settingsOpen}
        settings={qaSettings}
        onClose={() => {
          setSettingsOpen(false);
        }}
        onSave={() => undefined}
        onClearToken={() => undefined}
      />
    </div>
  );
}
