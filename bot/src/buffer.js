const ACCOUNT = "query { account { organizations { id } } }";
const CHANNELS = `query Channels($input: ChannelsInput!) {
  channels(input: $input) { id name displayName service isQueuePaused }
}`;
const CREATE = `mutation CreatePost($input: CreatePostInput!) {
  createPost(input: $input) {
    ... on PostActionSuccess { post { id dueAt } }
    ... on MutationError { message }
  }
}`;

/** Client for Buffer's GraphQL API: https://developers.buffer.com */
export class BufferClient {
  constructor(env) {
    this.url = env.BUFFER_API_BASE || "https://api.buffer.com";
    this.key = env.BUFFER_API_KEY;
  }

  async query(query, variables) {
    const res = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.key}` },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status === 401 || res.status === 403) throw new Error("Buffer rejected BUFFER_API_KEY. It may be wrong or expired.");
    if (res.status === 429) throw new Error("Buffer's request limit is reached. Try again later.");
    const body = await res.json().catch(() => null);
    if (body?.errors?.length) throw new Error(`Buffer: ${body.errors.map((e) => e.message).join("; ")}`);
    if (!res.ok || !body?.data) throw new Error(`Buffer failed with status ${res.status}.`);
    return body.data;
  }

  /** Every connected social account. */
  async channels() {
    this.known ??= (async () => {
      const { account } = await this.query(ACCOUNT);
      const lists = [];
      for (const { id } of account.organizations) {
        lists.push((await this.query(CHANNELS, { input: { organizationId: id } })).channels);
      }
      return lists.flat();
    })();
    return this.known;
  }

  /** `timing` holds mode, and dueAt or saveToDraft where they apply. */
  async createPost(channel, { text, images, story, timing }) {
    const input = {
      channelId: channel.id,
      text,
      schedulingType: "automatic",
      ...timing,
      assets: images.map((url) => ({ image: { url } })),
    };
    // Buffer treats a carousel as an ordinary post with several images.
    if (channel.service === "instagram") {
      input.metadata = { instagram: { type: story ? "story" : "post", shouldShareToFeed: !story } };
    }
    if (channel.service === "facebook") input.metadata = { facebook: { type: story ? "story" : "post" } };
    const { createPost } = await this.query(CREATE, { input });
    if (!createPost?.post) throw new Error(`Buffer: ${createPost?.message ?? "the post was not created"}`);
    return createPost.post;
  }
}
