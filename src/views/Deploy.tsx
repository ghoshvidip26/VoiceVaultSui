"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import { ProtectedRoute } from "@/components/layout/ProtectedRoute";
import { AgentCall } from "@/components/voice/AgentCall";
import { Navbar } from "@/components/layout/Navbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Loader2, Rocket, Mic2, BrainCircuit, DollarSign,
  Play, Pause, Trash2, CheckCircle2,
  PhoneCall, Headphones, GraduationCap, UserCircle2
} from "lucide-react";
import { toast } from "sonner";
import { useVoices, useWallet } from "@/hooks/useWallet";
import { api, type Agent } from "@/lib/api";
import { LLM_PROVIDERS } from "@/lib/llms";

// ── Templates ────────────────────────────────────────────────────────────────

const TEMPLATES = [
  {
    id: "sales",
    name: "Sales Agent",
    emoji: "💼",
    description: "Outbound sales calls using your voice",
    prompt: "You are an elite sales agent. Your goal is to engage prospects warmly, understand their needs, and present compelling value propositions. Be concise, confident, and always guide the conversation toward a positive outcome.",
  },
  {
    id: "support",
    name: "Support Agent",
    emoji: "🎧",
    description: "Inbound support, FAQs & booking",
    prompt: "You are a friendly customer support agent. Help users resolve their issues quickly and efficiently. Always be patient, empathetic, and solutions-focused.",
  },
  {
    id: "tutor",
    name: "Tutor Agent",
    emoji: "🎓",
    description: "Educational voice tutor",
    prompt: "You are an expert tutor. Break down complex topics into simple explanations. Ask clarifying questions, give examples, and adapt your teaching style to the learner's level.",
  },
  {
    id: "creator",
    name: "Creator Clone",
    emoji: "🎤",
    description: "Fans talk to your AI self",
    prompt: "You are a digital version of the creator. Respond in their authentic style — engaging, personal, and true to their brand. Share their perspectives and create meaningful interactions.",
  },
  {
    id: "custom",
    name: "Custom Agent",
    emoji: "⚙️",
    description: "Write your own system prompt",
    prompt: "",
  },
];

// ── Stepper ──────────────────────────────────────────────────────────────────

const STEPS = ["Voice", "Template", "Configure", "Deploy"];

function Stepper({ current }: { current: number }) {
  return (
    <div className="flex items-center gap-2 mb-10">
      {STEPS.map((label, i) => {
        const n = i + 1;
        const done = current > n;
        const active = current === n;
        return (
          <div key={n} className="flex items-center gap-2">
            <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium transition-all ${
              active  ? "bg-primary text-primary-foreground shadow" :
              done    ? "bg-primary/20 text-primary" :
                        "bg-muted text-muted-foreground"
            }`}>
              <span className={`flex items-center justify-center w-5 h-5 rounded-full text-xs font-bold ${
                active ? "bg-white/20" : done ? "bg-primary/30" : "bg-muted-foreground/20"
              }`}>{done ? "✓" : n}</span>
              <span className="hidden sm:inline">{label}</span>
            </div>
            {i < STEPS.length - 1 && (
              <div className={`h-px w-6 ${done ? "bg-primary" : "bg-border"}`} />
            )}
          </div>
        );
      })}
    </div>
  );
}

function StatusBadge({ status }: { status: Agent["status"] }) {
  if (status === "live")   return <Badge className="bg-green-600 hover:bg-green-600 text-xs">● Live</Badge>;
  if (status === "paused") return <Badge variant="secondary" className="text-xs">⏸ Paused</Badge>;
  return <Badge variant="outline" className="text-xs">○ Idle</Badge>;
}

// ── Page ─────────────────────────────────────────────────────────────────────

function Content() {
  const { address } = useWallet();
  const { data: voices, isLoading: loadingVoice } = useVoices(address);
  const ownVoice = voices?.[0];

  const [step, setStep] = useState(1);
  const [templateId, setTemplateId] = useState("");
  const [agentName, setAgentName] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [llmProvider, setLlmProvider] = useState<string>(LLM_PROVIDERS[0].value);
  const [pricePerCall, setPricePerCall] = useState("0.1");
  const [deploying, setDeploying] = useState(false);
  const [deployed, setDeployed] = useState<Agent | null>(null);
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [loadingAgents, setLoadingAgents] = useState(false);
  const [call, setCall] = useState<Agent | null>(null);

  // Listing needs a signature, so it waits for a click instead of prompting on page load.
  const loadAgents = async () => {
    setLoadingAgents(true);
    try {
      setAgents(await api.agents());
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoadingAgents(false);
    }
  };

  useEffect(() => {
    setAgents(null);
    setCall(null);
  }, [address]);

  const selectTemplate = (t: typeof TEMPLATES[0]) => {
    setTemplateId(t.id);
    if (!agentName) setAgentName(t.name);
    if (t.prompt) setSystemPrompt(t.prompt);
    setStep(3);
  };

  const handleDeploy = async () => {
    if (!ownVoice) return;
    setDeploying(true);
    try {
      const agent = await api.createAgent({
        voiceObjectId: ownVoice.objectId,
        agentName,
        templateId,
        systemPrompt,
        llm: llmProvider,
        pricePerCall: Number(pricePerCall) || 0,
      });
      setDeployed(agent);
      setAgents(await api.agents());
      toast.success("Agent deployed!", { description: agent.agent_name });
    } catch (err) {
      toast.error("Deployment failed", { description: (err as Error).message });
    } finally {
      setDeploying(false);
    }
  };

  const act = async (action: () => Promise<void>) => {
    try {
      await action();
      setAgents(await api.agents());
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handlePauseToggle = (agent: Agent) =>
    act(() => api.setAgentStatus(agent.id, agent.status === "live" ? "paused" : "live"));

  const handleDelete = (id: string) => {
    if (!confirm("Delete this agent? This cannot be undone.")) return;
    if (call?.id === id) setCall(null);
    void act(async () => {
      await api.deleteAgent(id);
      toast.success("Agent deleted");
    });
  };

  // ── Main ──────────────────────────────────────────────────────────────────

  return (
    <>
      <div className="min-h-screen bg-background">
        <Navbar />
        <main className="pt-32 pb-20">
          <div className="container max-w-2xl mx-auto px-4">

            <div className="mb-8">
              <h1 className="font-display text-4xl font-bold mb-2">
                Deploy Your <span className="gradient-text">Voice Agent</span>
              </h1>
              <p className="text-muted-foreground text-sm">
                Own Your Voice. Deploy Your Agent. Earn Forever.
              </p>
            </div>

            <Stepper current={step} />

            {/* ── Step 1: Voice ─────────────────────────────────────────────── */}
            {step === 1 && (
              <Card>
                <CardHeader>
                  <CardTitle>Select Your Voice</CardTitle>
                  <CardDescription>Your registered on-chain voice becomes the agent's voice</CardDescription>
                </CardHeader>
                <CardContent>
                  {loadingVoice ? (
                    <div className="flex items-center gap-2 text-muted-foreground py-8 justify-center">
                      <Loader2 className="h-5 w-5 animate-spin" /> Checking blockchain...
                    </div>
                  ) : ownVoice ? (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between p-4 rounded-xl border bg-primary/5">
                        <div>
                          <p className="font-semibold">{ownVoice.name}</p>
                          <p className="text-xs text-muted-foreground mt-0.5">{ownVoice.rights} · {ownVoice.price} SUI/use</p>
                        </div>
                        <Badge className="bg-green-600 hover:bg-green-600">Verified ✓</Badge>
                      </div>
                      <Button className="w-full" onClick={() => setStep(2)}>
                        Use This Voice →
                      </Button>
                    </div>
                  ) : (
                    <Alert>
                      <AlertDescription className="space-y-3">
                        <p className="font-medium">No registered voice found.</p>
                        <p className="text-sm text-muted-foreground">
                          Register your voice on-chain first, then come back to deploy your agent.
                        </p>
                        <Button asChild variant="outline" size="sm">
                          <Link href="/upload">Register Voice →</Link>
                        </Button>
                      </AlertDescription>
                    </Alert>
                  )}
                </CardContent>
              </Card>
            )}

            {/* ── Step 2: Template ──────────────────────────────────────────── */}
            {step === 2 && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-semibold text-lg">Pick a Template</h2>
                  <Button variant="ghost" size="sm" onClick={() => setStep(1)}>← Back</Button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {TEMPLATES.map(t => (
                    <button
                      key={t.id}
                      onClick={() => selectTemplate(t)}
                      className="text-left p-4 border rounded-xl transition-all hover:border-primary hover:bg-primary/5 active:scale-[0.98]"
                    >
                      <div className="text-2xl mb-2">{t.emoji}</div>
                      <p className="font-semibold text-sm">{t.name}</p>
                      <p className="text-xs text-muted-foreground mt-1">{t.description}</p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* ── Step 3: Configure ─────────────────────────────────────────── */}
            {step === 3 && (
              <Card>
                <CardHeader>
                  <CardTitle>Configure Agent</CardTitle>
                  <CardDescription>
                    {TEMPLATES.find(t => t.id === templateId)?.emoji}{" "}
                    {TEMPLATES.find(t => t.id === templateId)?.name}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="space-y-2">
                    <Label>Agent Name</Label>
                    <Input
                      value={agentName}
                      onChange={e => setAgentName(e.target.value)}
                      placeholder="e.g. Alex Support Bot"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label>System Prompt</Label>
                    <Textarea
                      value={systemPrompt}
                      onChange={e => setSystemPrompt(e.target.value)}
                      placeholder="Describe how your agent should behave..."
                      className="min-h-[110px]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>LLM Provider</Label>
                      <Select value={llmProvider} onValueChange={setLlmProvider}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {LLM_PROVIDERS.map(p => (
                            <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-2">
                      <Label>Price per Call (SUI)</Label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={pricePerCall}
                        onChange={e => setPricePerCall(e.target.value)}
                        placeholder="0.10"
                      />
                    </div>
                  </div>

                  <div className="flex gap-3 pt-2">
                    <Button variant="outline" onClick={() => setStep(2)} className="flex-1">← Back</Button>
                    <Button
                      onClick={() => setStep(4)}
                      disabled={!agentName.trim() || !systemPrompt.trim()}
                      className="flex-1"
                    >
                      Review & Deploy →
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* ── Step 4: Deploy ──────────────────────────────────────────��─── */}
            {step === 4 && (
              <div className="space-y-4">
                {!deployed ? (
                  <Card>
                    <CardHeader>
                      <CardTitle>Review & Deploy</CardTitle>
                      <CardDescription>Confirm your agent configuration</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-5">
                      <div className="rounded-xl border bg-muted/30 divide-y">
                        {[
                          ["Voice",    ownVoice?.name || "—"],
                          ["Template", TEMPLATES.find(t => t.id === templateId)?.name || "—"],
                          ["Agent",    agentName],
                          ["LLM",      LLM_PROVIDERS.find(p => p.value === llmProvider)?.label || llmProvider],
                          ["Price",    `${pricePerCall} SUI / call`],
                        ].map(([k, v]) => (
                          <div key={k} className="flex justify-between items-center px-4 py-2.5 text-sm">
                            <span className="text-muted-foreground">{k}</span>
                            <span className="font-medium">{v}</span>
                          </div>
                        ))}
                      </div>

                      <div className="flex gap-3">
                        <Button variant="outline" onClick={() => setStep(3)} className="flex-1">← Back</Button>
                        <Button onClick={handleDeploy} disabled={deploying} className="flex-1" size="lg">
                          {deploying
                            ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Deploying...</>
                            : <><Rocket className="mr-2 h-4 w-4" />Deploy Agent</>}
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                ) : (
                  <Card className="border-green-500/40 bg-green-500/5">
                    <CardContent className="pt-6 space-y-5">
                      <div className="flex items-center gap-3">
                        <CheckCircle2 className="h-8 w-8 text-green-500 shrink-0" />
                        <div>
                          <p className="font-semibold text-green-600 dark:text-green-400">Agent Live!</p>
                          <p className="text-sm text-muted-foreground">{deployed.agent_name} speaks with your voice.</p>
                        </div>
                      </div>
                      <Button className="w-full" onClick={() => setCall(deployed)}>
                        <PhoneCall className="mr-2 h-4 w-4" /> Talk to it
                      </Button>
                      <Button variant="outline" className="w-full" onClick={() => {
                        setStep(1); setDeployed(null);
                        setAgentName(""); setTemplateId(""); setSystemPrompt("");
                      }}>
                        + Deploy Another Agent
                      </Button>
                    </CardContent>
                  </Card>
                )}
              </div>
            )}

            {/* ── Your Agents ───────────────────────────────────────────────── */}
            <div className="mt-16">
              <h2 className="text-xl font-semibold mb-5">Your Agents</h2>
              {call && <AgentCall key={call.id} agent={call} onClose={() => setCall(null)} />}

              {agents === null && !loadingAgents ? (
                <Button variant="outline" className="w-full" onClick={loadAgents}>Show my agents</Button>
              ) : loadingAgents || !agents ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : agents.length === 0 ? (
                <div className="text-center py-12 border-2 border-dashed rounded-xl">
                  <Rocket className="h-10 w-10 mx-auto mb-3 text-muted-foreground/30" />
                  <p className="text-muted-foreground text-sm">No agents deployed yet</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {agents.map(agent => (
                    <Card key={agent.id}>
                      <CardContent className="py-4 px-5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold truncate">{agent.agent_name}</span>
                              <StatusBadge status={agent.status} />
                              <Badge variant="outline" className="text-xs">{agent.llm_provider}</Badge>
                            </div>
                            <p className="text-xs text-muted-foreground mt-1">
                              🎤 {agent.voice_name || "—"} · {agent.price_per_call} SUI/call
                            </p>
                            <p className="text-xs text-muted-foreground">
                              📞 {agent.calls_count} calls
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Button size="sm" onClick={() => setCall(agent)} disabled={agent.status === "paused"}>
                              <Play className="h-3.5 w-3.5 mr-1" /> Talk
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => handlePauseToggle(agent)}>
                              {agent.status === "live"
                                ? <><Pause className="h-3.5 w-3.5 mr-1" />Pause</>
                                : <><Play className="h-3.5 w-3.5 mr-1" />Resume</>}
                            </Button>
                            <Button
                              size="sm" variant="ghost"
                              className="text-destructive hover:text-destructive"
                              onClick={() => handleDelete(agent.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </div>

          </div>
        </main>
      </div>
    </>
  );
}

export default function Deploy() {
  return (
    <ProtectedRoute>
      <Content />
    </ProtectedRoute>
  );
}
