const RATIOS = { post: "4:5", square: "1:1", story: "9:16" };

async function generate(env, model, prompt, generationConfig) {
  const base = env.GEMINI_API_BASE || "https://generativelanguage.googleapis.com";
  const res = await fetch(`${base}/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`Gemini failed (${res.status}): ${body?.error?.message ?? "no details"}`);
  const candidate = body?.candidates?.[0];
  // Thinking models can return draft parts; only the finished ones count.
  const parts = (candidate?.content?.parts ?? []).filter((p) => !p.thought);
  return { parts, reason: candidate?.finishReason ?? body?.promptFeedback?.blockReason ?? "no result" };
}

export async function writeText(env, prompt) {
  const { parts, reason } = await generate(env, env.GEMINI_TEXT_MODEL, prompt);
  const text = parts.map((p) => p.text ?? "").join("").trim();
  if (!text) throw new Error(`Gemini wrote nothing (${reason}).`);
  return text;
}

/** Generate an image and return it as a data: address. */
export async function drawImage(env, prompt, format) {
  const { parts, reason } = await generate(env, env.GEMINI_IMAGE_MODEL, prompt, {
    responseModalities: ["TEXT", "IMAGE"],
    imageConfig: { aspectRatio: RATIOS[format] },
  });
  const image = parts.findLast((p) => p.inlineData?.data)?.inlineData;
  if (!image) throw new Error(`Gemini made no image (${reason}). Try a different description.`);
  return `data:${image.mimeType};base64,${image.data}`;
}
