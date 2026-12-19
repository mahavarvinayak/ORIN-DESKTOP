/** Universal chat-model filtering and deterministic ranking for OpenAI-compatible model catalogs. */

export interface ModelRowMeta {
  type?: unknown;
  architecture?: unknown;
  task?: unknown;
  deprecated?: unknown;
  status?: unknown;
  active?: unknown;
  archived?: unknown;
  sunset?: unknown;
  deprecation_date?: unknown;
}

/** True when a provider model record explicitly marks itself deprecated, retired, archived, inactive, or past sunset. */
export function isDeprecatedModelRow(meta: ModelRowMeta | undefined, nowMs: number = Date.now()): boolean {
  if (!meta) return false;
  if (meta.deprecated === true || meta.active === false || meta.archived === true) return true;
  if (typeof meta.status === "string" && /^(?:deprecated|retired|sunset|disabled|inactive|archived)$/i.test(meta.status.trim())) {
    return true;
  }
  for (const raw of [meta.sunset, meta.deprecation_date]) {
    if (typeof raw === "string" && raw.trim()) {
      const ts = Date.parse(raw.trim());
      if (Number.isFinite(ts) && ts <= nowMs) return true;
    }
  }
  return false;
}

const NON_CHAT_TYPES = new Set([
  "embedding", "embeddings", "image", "images", "audio", "tts", "stt", "speech",
  "transcription", "video", "rerank", "reranker", "moderation", "guard",
  "classification", "ner", "ocr", "detection", "segmentation", "diffusion",
  "translation",
]);

const OPENAI_NON_CHAT_RE = /^(?:text-embedding|embedding|whisper|tts-|dall-e|gpt-image|chatgpt-image|babbage|davinci|omni-moderation|text-moderation|sora|gpt-audio|gpt-realtime|computer-use)/i;
const OPENAI_NON_CHAT_SUFFIX_RE = /-(?:embedding|realtime|audio|transcribe|tts|moderation|image|search|codex|computer-use|deep-research|pro|instruct)(?:$|-)/i;

const UNIVERSAL_NON_CHAT_PATTERNS: readonly RegExp[] = [
  // Embeddings, vectorizers, and dense retrievers
  /(?:^|[/._-])(?:embed|embedding|embeddings|nv-embed\w*|bge|e5|gte|arctic-embed\w*|mxbai-embed\w*|nomic-embed\w*|jina-embed\w*|voyage|text-embedding\w*|text-similarity\w*|text-search\w*|minilm\w*|all-mpnet\w*|embeddinggemma\w*|snowflake-arctic-embed\w*|multilingual-e5\w*)(?:$|[/._-])/i,
  // Rerankers
  /(?:^|[/._-])(?:rerank|reranker|reranking|nv-rerank\w*|colbert\w*)(?:$|[/._-])/i,
  // Audio, speech, TTS, STT, ASR, music
  /(?:^|[/._-])(?:whisper\w*|tts|stt|asr|parakeet\w*|canary-asr\w*|fastpitch\w*|hifigan\w*|kokoro\w*|orpheus-tts\w*|chatterbox\w*|cosyvoice\w*|f5-tts\w*|fish-speech\w*|musicgen\w*|lyria\w*|magpie-tts\w*|riva-(?:asr|tts)\w*|transcribe\w*|transcription|gpt-audio\w*|native-audio\w*|audio-preview|bulbul\w*|saaras\w*|saarika\w*|playai-tts\w*|voxtral-mini-transcribe\w*)(?:$|[/._-])/i,
  // Realtime / live voice-only sessions
  /(?:^|[/._-])(?:realtime|gpt-realtime\w*|live-api)(?:$|[/._-])|-live-/i,
  // Image & video generation, diffusion, vision-only encoders, upscalers, 3D
  /(?:^|[/._-])(?:dall-e\w*|dalle\w*|gpt-image\w*|chatgpt-image\w*|imagen\w*|flux|stable-diffusion\w*|sdxl\w*|sd3\w*|sd-3\w*|playground-v\w*|kandinsky\w*|kolors\w*|recraft\w*|ideogram\w*|hidream\w*|qwen-image\w*|janus-pro\w*|cosmos-(?:predict|transfer|diffusion)\w*|edify\w*|fuyu-8b\w*|clip|nvclip|siglip\w*|dinov2\w*|nv-dinov2\w*|eva-clip\w*|grounding-dino\w*|nv-grounding\w*|florence-2\w*|deplot\w*|kosmos-2\w*|paligemma\w*|neva-22b\w*|trellis\w*|shap-e\w*|controlnet\w*|real-esrgan\w*|esrgan\w*|inpaint\w*|auraflow\w*|omnigen\w*|seedream\w*|wan2\w*|ltx-video\w*|hunyuan-(?:video|image)\w*|cogvideo\w*|cogview\w*|kling\w*|sora\w*|veo\w*|minimax-video\w*|hailuo\w*|mochi-1\w*|animatediff\w*|bria-\w*|juggernaut\w*|dreamshaper\w*)(?:$|[/._-])/i,
  // Moderation, guardrails, safety classifiers, reward models, encoders
  /(?:^|[/._-])(?:moderation|omni-moderation\w*|text-moderation\w*|llama-guard\w*|llamaguard\w*|shieldgemma\w*|prompt-guard\w*|wildguard\w*|aegis-ai-content-safety\w*|nemoguard\w*|content-safety\w*|safety-guard\w*|guardrail\w*|topic-control\w*|jailbreak\w*|rewardmodel\w*|reward-model\w*|helpsteer\w*|steerlm\w*|armorm\w*|skywork-reward\w*|deberta\w*|roberta\w*|electra\w*|modernbert\w*|bert-(?:base|large)\w*|distilbert\w*|megatron-bert\w*)(?:$|[/._-])/i,
  /(?:^|[/._-])reward(?:$|[/._-])/i,
  // NER, PII, OCR, document layout parsing, and non-chat science/bio/weather models
  /(?:^|[/._-])(?:gliner\d*\w*|pii|presidio\w*|nv-ingest\w*|nemoretriever\w*|page-elements\w*|graphic-elements\w*|table-structure\w*|paddleocr\w*|ocdrnet\w*|got-ocr\w*|olmocr\w*|dots\.ocr\w*|nougat\w*|donut\w*|alphafold\w*|esm2|esmfold\w*|openfold\w*|diffdock\w*|molmim\w*|genmol\w*|bionemo\w*|evo2\w*|rfdiffusion\w*|proteinmpnn\w*|msa-search\w*|corrdiff\w*|fourcastnet\w*|earth-2\w*|streampetr\w*|bevformer\w*|sparse4d\w*|usdsearch\w*|usdcode\w*)(?:$|[/._-])/i,
  // Legacy completions, base FIM code-completion models, and non-chat endpoints
  /(?:^|[/._-])(?:text-)?(?:babbage|davinci|curie|ada)(?:$|[-._]\d)/i,
  /^ada$/i,
  /(?:^|[/._-])(?:starcoder\w*|santacoder\w*|incoder\w*|codegen\w*|replit-code\w*|sqlcoder\w*|fim|fill-in-the-middle|autocomplete|code-davinci\w*|code-cushman\w*|aqa|computer-use-preview|deep-research)(?:$|[/._-])/i,
  /(?:^|[/._-])codellama-\d+b-python(?:$|[/._-])/i,
  // Translation-only models
  /(?:^|[/._-])(?:riva-translate\w*|mayura\w*|nllb\w*|m2m100\w*|opus-mt\w*|mbart\w*)(?:$|[/._-])/i,
];

const CHAT_OR_INSTRUCT_RE = /(?:^|[/._-])(?:chat|instruct|it|conversational|assistant)(?:$|[/._-])/i;

function normalizeIdForCheck(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^models\//, "")
    .replace(/:(?:free|extended|nitro|floor|online|thinking|latest|exacto)$/i, "");
}

function metaRejectsChat(meta: ModelRowMeta | undefined): boolean {
  if (!meta) return false;
  if (isDeprecatedModelRow(meta)) return true;
  if (typeof meta.type === "string" && NON_CHAT_TYPES.has(meta.type.trim().toLowerCase())) {
    return true;
  }
  if (meta.architecture && typeof meta.architecture === "object" && !Array.isArray(meta.architecture)) {
    const out = (meta.architecture as { output_modalities?: unknown }).output_modalities;
    if (Array.isArray(out) && out.length > 0 && !out.includes("text")) {
      return true;
    }
  }
  if (meta.task && typeof meta.task === "object" && !Array.isArray(meta.task)) {
    const name = (meta.task as { name?: unknown }).name;
    if (typeof name === "string") {
      const lower = name.toLowerCase();
      if (
        /(?:embedding|classification|image|speech|translation|summarization|object detection|audio|rerank)/.test(lower)
        && !/(?:text generation|chat)/.test(lower)
      ) {
        return true;
      }
    }
  }
  return false;
}

/** OpenAI's own catalog: only chat-completions GPT/ChatGPT/o-series models. */
export function isOpenAIChatModelId(id: string): boolean {
  const bare = normalizeIdForCheck(id);
  if (!/^(?:gpt-|chatgpt-|o\d)/i.test(bare)) return false;
  return !OPENAI_NON_CHAT_RE.test(bare) && !OPENAI_NON_CHAT_SUFFIX_RE.test(bare);
}

/** Gemini's OpenAI-compatible endpoint: strips `models/` and rejects non-chat media/embedding models. */
export function normalizeGeminiChatModelId(id: string): string | null {
  const bare = id.trim().replace(/^models\//i, "");
  if (!bare.toLowerCase().startsWith("gemini-")) return null;
  if (/(?:embedding|tts|image|imagen|veo|lyria|aqa|live|native-audio|robotics|computer-use)/i.test(bare)) return null;
  return bare;
}

/** True when a model ID (and optional provider row metadata) represents a chat/text-generation model. */
export function isChatCapableModel(id: string, meta?: ModelRowMeta): boolean {
  const bare = normalizeIdForCheck(id);
  if (!bare) return false;
  if (metaRejectsChat(meta)) return false;
  for (const pattern of UNIVERSAL_NON_CHAT_PATTERNS) {
    if (pattern.test(bare)) return false;
  }
  // Reject explicit base/pretrained checkpoints unless labeled chat/instruct.
  if (/(?:-base|-pt)$/i.test(bare) && !CHAT_OR_INSTRUCT_RE.test(bare)) {
    return false;
  }
  return true;
}

/** Deterministic chat-first score so top suggested models favor flagship general chat over niche/tiny variants. */
export function chatModelRankScore(id: string): number {
  if (!isChatCapableModel(id)) return -100;
  const bare = normalizeIdForCheck(id);
  const name = bare.includes("/") ? bare.slice(bare.lastIndexOf("/") + 1) : bare;
  let score = 0;

  // Modern flagship & high-utility chat families
  if (/^gpt-5(?:\.|\b)/.test(name)) score += 60;
  else if (name.startsWith("gpt-4.1")) score += 52;
  else if (name.startsWith("gpt-4o")) score += 48;
  else if (/^(?:o3|o4-mini|o1)\b/.test(name)) score += 50;
  else if (/^claude-(?:opus|sonnet)-5/.test(name)) score += 62;
  else if (/^claude-(?:opus|sonnet)-4/.test(name)) score += 58;
  else if (/^claude-3[.-]7-sonnet/.test(name)) score += 50;
  else if (name.startsWith("claude-")) score += 40;
  else if (name.startsWith("gemini-3")) score += 58;
  else if (name.startsWith("gemini-2.5")) score += 54;
  else if (name.startsWith("gemini-")) score += 42;
  else if (name.startsWith("qwen4")) score += 56;
  else if (name.startsWith("qwen3.5")) score += 54;
  else if (name.startsWith("qwen3")) score += 50;
  else if (name.startsWith("qwen2.5")) score += 40;
  else if (/^deepseek-(?:v3|r1|chat|reasoner)/.test(name)) score += 52;
  else if (/^llama-?4/.test(name)) score += 52;
  else if (/^llama-?3\.3/.test(name)) score += 48;
  else if (/^llama-?3\.1/.test(name)) score += 42;
  else if (/^kimi-k[23]/.test(name)) score += 50;
  else if (/^glm-[45]/.test(name)) score += 48;
  else if (name.startsWith("grok-4")) score += 52;
  else if (name.startsWith("grok-3")) score += 46;
  else if (name.startsWith("mistral-large")) score += 48;
  else if (name.startsWith("mistral-medium")) score += 44;
  else if (/^command-a\b/.test(name)) score += 46;
  else if (name.startsWith("command-r-plus")) score += 42;
  else if (name.startsWith("sonar-pro")) score += 48;
  else if (/^sonar\b/.test(name)) score += 44;
  else if (name.startsWith("gemma-4")) score += 46;
  else if (name.startsWith("gemma-3")) score += 40;
  else if (/^minimax-m[12]/.test(name)) score += 44;
  else if (/^sarvam-m\b/.test(name)) score += 44;
  else if (name.startsWith("nemotron") || bare.includes("nemotron")) score += 42;
  else if (name.startsWith("phi-4")) score += 38;
  else if (/^step-[23]/.test(name)) score += 38;
  else if (name.startsWith("gpt-oss")) score += 44;
  else if (/^llama-?3/.test(name)) score += 34;

  // Prefer general instruct/chat-tuned checkpoints
  if (CHAT_OR_INSTRUCT_RE.test(name)) score += 10;

  // Parameter-size preference (prefer capable mid/large models over tiny ones)
  const sizeMatch = /(?:^|[-_.])(\d+(?:\.\d+)?)b(?:$|[-_.])/.exec(name);
  if (sizeMatch) {
    const billions = Number(sizeMatch[1]);
    if (billions >= 70) score += 8;
    else if (billions >= 24) score += 6;
    else if (billions >= 7) score += 3;
    else if (billions < 3) score -= 8;
  }

  // Push narrower or unstable variants below flagship general chat
  if (/(?:^|[-_.])(?:coder|codestral|devstral|codellama)(?:$|[-_.])/.test(name)) score -= 8;
  if (/(?:^|[-_.])(?:math|prover)(?:$|[-_.])/.test(name)) score -= 10;
  if (/(?:^|[-_.])(?:vl|vision)(?:$|[-_.])/.test(name)) score -= 4;
  if (/(?:^|[-_.])(?:nano|mini|tiny|small|lite|flash-lite|haiku)(?:$|[-_.])/.test(name)) score -= 5;
  if (/(?:^|[-_.])(?:preview|experimental|exp|alpha|beta|nightly)(?:$|[-_.])/.test(name)) score -= 6;
  if (/(?:-\d{4}-\d{2}-\d{2}|-\d{8})$/.test(name)) score -= 4;

  return score;
}

/** Returns a new array sorted deterministically from best general chat model to least, preserving order on ties. */
export function rankChatModels<T extends { id: string }>(options: readonly T[]): T[] {
  return options
    .map((option, index) => ({ option, index, score: chatModelRankScore(option.id) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.option);
}
