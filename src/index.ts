import { Hono } from "hono";
import { registerSnapHandler } from "@farcaster/snap-hono";
import { createTursoDataStore } from "@farcaster/snap-turso";

const app = new Hono();
const store = createTursoDataStore();

// ─── Types ────────────────────────────────────────────────────────────────────

interface Chain {
  id: string;
  sentences: string[];
  fids: number[];
  promptWord: string;
}

// ─── Word bank ────────────────────────────────────────────────────────────────

const SEED_WORDS = [
  "morning", "light", "river", "stone", "wind", "leaf", "door",
  "shadow", "song", "cloud", "rain", "fire", "moon", "forest",
  "bread", "hand", "clock", "dream", "salt", "glass", "flower",
  "table", "quiet", "bird", "mountain", "snow", "letter", "mirror",
  "candle", "path", "ocean", "lantern", "tree", "thread", "star",
  "garden", "window", "bridge", "thunder", "soil", "honey", "chalk",
];

function randomSeedWord(): string {
  return SEED_WORDS[Math.floor(Math.random() * SEED_WORDS.length)];
}

function getLastWord(sentence: string): string {
  const clean = sentence.replace(/[.,!?;:]+$/, "").trim();
  const words = clean.split(/\s+/);
  return words[words.length - 1].toLowerCase().replace(/[^a-z]/g, "") || "light";
}

function getBaseUrl(request: Request): string {
  const fromEnv = process.env.SNAP_PUBLIC_BASE_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  const forwardedHost = request.headers.get("x-forwarded-host");
  const hostHeader = request.headers.get("host");
  const host = (forwardedHost ?? hostHeader)?.split(",")[0].trim();
  const isLoopback =
    host !== undefined &&
    /^(localhost|127\.0\.0\.1|\[::1\]|::1)(:\d+)?$/.test(host);
  const forwardedProto = request.headers.get("x-forwarded-proto");
  const proto = forwardedProto
    ? forwardedProto.split(",")[0].trim().toLowerCase()
    : isLoopback
    ? "http"
    : "https";
  if (host) return `${proto}://${host}`.replace(/\/$/, "");
  return `http://localhost:${process.env.PORT ?? "3003"}`;
}

// ─── Chain storage helpers ────────────────────────────────────────────────────

async function getChain(chainId: string): Promise<Chain | null> {
  return (await store.get(`chain:${chainId}`)) as Chain | null;
}

async function setChain(chain: Chain): Promise<void> {
  await store.set(`chain:${chain.id}`, chain);
}

async function newChain(): Promise<Chain> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const chain: Chain = {
    id,
    sentences: [],
    fids: [],
    promptWord: randomSeedWord(),
  };
  await setChain(chain);
  return chain;
}

// ─── Build poem text ──────────────────────────────────────────────────────────

function buildPoemText(chain: Chain): string {
  return chain.sentences.join("\n");
}

// ─── Snap pages ───────────────────────────────────────────────────────────────

/**
 * Page shown when user opens the snap for the first time (GET) or a new chain starts.
 * Shows the prompt word and an input field.
 */
function writePage(chain: Chain, base: string) {
  const step = chain.sentences.length + 1;
  const isFirst = step === 1;
  const promptLabel = isFirst
    ? `Write one sentence for a collaborative poem. Be inspired by the word: "${chain.promptWord}"`
    : `Write one sentence for a collaborative poem. The last word of the previous sentence is: "${chain.promptWord}"`;
  const subtext = `Line ${step} of 9`;

  return {
    version: "2.0" as const,
    theme: { accent: "teal" as const },
    ui: {
      root: "page",
      elements: {
        page: {
          type: "stack" as const,
          props: {},
          children: ["title", "prompt", "subtext", "sep", "input", "submit"],
        },
        title: {
          type: "text" as const,
          props: { content: "Chain Poem", weight: "bold" as const },
        },
        prompt: {
          type: "text" as const,
          props: { content: promptLabel },
        },
        subtext: {
          type: "text" as const,
          props: { content: subtext, size: "sm" as const },
        },
        sep: { type: "separator" as const, props: {} },
        input: {
          type: "input" as const,
          props: {
            name: "sentence",
            label: "Your sentence",
            placeholder: "Write one sentence…",
            maxLength: 280,
          },
        },
        submit: {
          type: "button" as const,
          props: { label: "Add my line", variant: "primary" as const },
          on: {
            press: {
              action: "submit" as const,
              params: { target: `${base}/write?chain=${chain.id}` },
            },
          },
        },
      },
    },
  };
}

/**
 * Confirmation page: shows the sentence just added and prompts a share.
 */
function confirmedPage(
  chain: Chain,
  sentence: string,
  base: string,
  userFid: number
) {
  const step = chain.sentences.length; // already added
  const remaining = 9 - step;
  const nextWord = getLastWord(sentence);
  const shareText =
    remaining > 0
      ? `I just added line ${step} to a chain poem on Farcaster! Your prompt word is "${nextWord}". Add the next line 👇`
      : "";

  const shareEmbedUrl = `${base}/?chain=${chain.id}`;

  const children =
    remaining > 0
      ? ["title", "added", "progress", "sep", "share-info", "share-btn"]
      : ["title", "poem-label", "poem", "sep", "congrats", "share-btn"];

  const elements: Record<string, unknown> = {
    page: {
      type: "stack",
      props: {},
      children,
    },
    title: {
      type: "text",
      props: { content: "Chain Poem", weight: "bold" },
    },
    sep: { type: "separator", props: {} },
    "share-btn": {
      type: "button",
      props: {
        label: remaining > 0 ? "Share & invite next poet" : "Share the poem",
        variant: "primary",
        icon: "share",
      },
      on: {
        press: {
          action: "compose_cast",
          params: remaining > 0
            ? {
                text: shareText,
                embeds: [shareEmbedUrl],
              }
            : {
                text: `✨ A 9-line chain poem just finished on Farcaster!\n\n${buildPoemText(chain)}`,
                embeds: [shareEmbedUrl],
              },
        },
      },
    },
  };

  if (remaining > 0) {
    Object.assign(elements, {
      added: {
        type: "text",
        props: { content: `"${sentence}"`, size: "sm" as const },
      },
      progress: {
        type: "progress",
        props: { value: step, max: 9, label: `${step} of 9 lines` },
      },
      "share-info": {
        type: "text",
        props: {
          content: `Pass it on! The next poet's word is "${nextWord}".`,
          size: "sm" as const,
          align: "center" as const,
        },
      },
    });
  } else {
    // Poem complete!
    const poemLines = chain.sentences.join("\n");
    const truncated =
      poemLines.length > 280 ? poemLines.slice(0, 277) + "…" : poemLines;
    Object.assign(elements, {
      "poem-label": {
        type: "text",
        props: { content: "The poem is complete ✨", weight: "bold" as const },
      },
      poem: {
        type: "text",
        props: { content: truncated, size: "sm" as const },
      },
      congrats: {
        type: "text",
        props: {
          content: "9 poets, 9 lines, one poem. Share it with the world!",
          size: "sm" as const,
          align: "center" as const,
        },
      },
    });
  }

  return {
    version: "2.0" as const,
    theme: { accent: "teal" as const },
    effects: remaining === 0 ? (["confetti"] as string[]) : undefined,
    ui: {
      root: "page",
      elements: elements as Record<
        string,
        {
          type: string;
          props: Record<string, unknown>;
          children?: string[];
          on?: unknown;
        }
      >,
    },
  };
}

/**
 * Landing page for a chain URL — shows status and lets the next poet join.
 */
function chainLandingPage(chain: Chain, base: string) {
  const step = chain.sentences.length + 1;
  const full = chain.sentences.length >= 9;

  if (full) {
    const poemLines = chain.sentences.join("\n");
    const truncated =
      poemLines.length > 280 ? poemLines.slice(0, 277) + "…" : poemLines;
    return {
      version: "2.0" as const,
      theme: { accent: "teal" as const },
      ui: {
        root: "page",
        elements: {
          page: {
            type: "stack" as const,
            props: {},
            children: ["title", "poem-label", "poem", "sep", "new-btn"],
          },
          title: {
            type: "text" as const,
            props: { content: "Chain Poem", weight: "bold" as const },
          },
          "poem-label": {
            type: "text" as const,
            props: { content: "A finished poem:", size: "sm" as const },
          },
          poem: {
            type: "text" as const,
            props: { content: truncated, size: "sm" as const },
          },
          sep: { type: "separator" as const, props: {} },
          "new-btn": {
            type: "button" as const,
            props: { label: "Start a new poem", variant: "primary" as const },
            on: {
              press: {
                action: "submit" as const,
                params: { target: `${base}/new` },
              },
            },
          },
        },
      },
    };
  }

  const word = chain.promptWord;
  return {
    version: "2.0" as const,
    theme: { accent: "teal" as const },
    ui: {
      root: "page",
      elements: {
        page: {
          type: "stack" as const,
          props: {},
          children: ["title", "status", "progress", "prompt", "join-btn"],
        },
        title: {
          type: "text" as const,
          props: { content: "Chain Poem", weight: "bold" as const },
        },
        status: {
          type: "text" as const,
          props: {
            content: `${chain.sentences.length} of 9 lines written`,
            size: "sm" as const,
          },
        },
        progress: {
          type: "progress" as const,
          props: { value: chain.sentences.length, max: 9, label: `Line ${step} needed` },
        },
        prompt: {
          type: "text" as const,
          props: {
            content: `Your word: "${word}"`,
            weight: "bold" as const,
          },
        },
        "join-btn": {
          type: "button" as const,
          props: { label: "Write line " + step, variant: "primary" as const },
          on: {
            press: {
              action: "submit" as const,
              params: { target: `${base}/join?chain=${chain.id}` },
            },
          },
        },
      },
    },
  };
}

// ─── Register snap handler ────────────────────────────────────────────────────

registerSnapHandler(
  app,
  async (ctx) => {
    const base = getBaseUrl(ctx.request);
    const url = new URL(ctx.request.url);
    const path = url.pathname;

    // ── GET: landing / chain view ──────────────────────────────────────────
    if (ctx.action.type === "get") {
      const chainId = url.searchParams.get("chain");
      if (chainId) {
        const chain = await getChain(chainId);
        if (chain) return chainLandingPage(chain, base);
      }
      // Default: start a fresh chain
      const chain = await newChain();
      return writePage(chain, base);
    }

    // ── POST: /new — create a fresh chain ─────────────────────────────────
    if (path === "/new") {
      const chain = await newChain();
      return writePage(chain, base);
    }

    // ── POST: /join — show write page for existing chain ──────────────────
    if (path === "/join") {
      const chainId = url.searchParams.get("chain");
      if (!chainId) {
        const chain = await newChain();
        return writePage(chain, base);
      }
      const chain = await getChain(chainId);
      if (!chain || chain.sentences.length >= 9) {
        const fresh = await newChain();
        return writePage(fresh, base);
      }
      return writePage(chain, base);
    }

    // ── POST: /write — submit a sentence ──────────────────────────────────
    if (path === "/write") {
      const chainId = url.searchParams.get("chain");
      const fid = ctx.action.user.fid;
      const rawSentence = (ctx.action.inputs?.["sentence"] as string) ?? "";
      const sentence = rawSentence.trim();

      if (!sentence) {
        // No sentence typed — re-show write page
        if (chainId) {
          const chain = await getChain(chainId);
          if (chain && chain.sentences.length < 9) return writePage(chain, base);
        }
        const chain = await newChain();
        return writePage(chain, base);
      }

      let chain: Chain | null = chainId ? await getChain(chainId) : null;
      if (!chain || chain.sentences.length >= 9) {
        chain = await newChain();
      }

      // Prevent duplicate FIDs in a chain (same person can't add twice to same chain)
      // But don't hard-block — just note. For simplicity we allow it (many anon uses).

      chain.sentences.push(sentence);
      chain.fids.push(fid);

      if (chain.sentences.length < 9) {
        // Update prompt word for next person
        chain.promptWord = getLastWord(sentence);
      }

      await setChain(chain);

      return confirmedPage(chain, sentence, base, fid);
    }

    // ── Fallback ───────────────────────────────────────────────────────────
    const chain = await newChain();
    return writePage(chain, base);
  },
  {
    title: "Chain Poem",
    description:
      "A collaborative snap where 9 people each write one sentence. The last word of each line becomes the first prompt of the next.",
  }
);

export default app;
