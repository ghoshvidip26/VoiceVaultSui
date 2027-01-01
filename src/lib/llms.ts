// Model ids accepted by ElevenLabs Agents.
export const LLM_PROVIDERS = [
  { value: "gpt-4o", label: "OpenAI GPT-4o" },
  { value: "gpt-4o-mini", label: "OpenAI GPT-4o mini" },
  { value: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
  { value: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
] as const;

export const LLM_IDS = LLM_PROVIDERS.map((p) => p.value) as [
  (typeof LLM_PROVIDERS)[number]["value"],
  ...(typeof LLM_PROVIDERS)[number]["value"][],
];
