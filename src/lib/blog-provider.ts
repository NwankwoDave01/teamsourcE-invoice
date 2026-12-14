
export type ArticleBlock =
  | { type: "paragraph"; text: string }
  | { type: "heading"; level: 2 | 3; text: string }
  | { type: "list"; items: string[] }
  | { type: "image"; src: string; alt: string; caption?: string };

export interface BlogArticle {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  category: string;
  featuredImage: string;
  imageAlt: string;
  publishedAt?: string;
  readingTime: number;
  status: "published" | "draft-sample";
  isPlaceholder: boolean;
  seo?: {
    description?: string;
    canonicalUrl?: string;
    socialImage?: string;
  };
  body: ArticleBlock[];
}

export interface BlogProvider {
  getArticles(): Promise<BlogArticle[]>;
  getArticle(slug: string): Promise<BlogArticle | undefined>;
  isConfigured: boolean;
}

type WordPressPost = {
  id: number;
  slug: string;
  date?: string;
  date_gmt?: string;
  status: string;
  link?: string;
  title?: { rendered?: string };
  excerpt?: { rendered?: string };
  content?: { rendered?: string };
  categories?: number[];
  _embedded?: {
    "wp:term"?: Array<
      Array<{ id?: number; name?: string; taxonomy?: string }>
    >;
    "wp:featuredmedia"?: Array<{
      source_url?: string;
      alt_text?: string;
    }>;
  };
  yoast_head_json?: {
    description?: string;
    og_image?: Array<{ url?: string }>;
  };
};

type WordPressCategory = {
  id: number;
  slug: string;
  name: string;
};

function textFromHtml(value = ""): string {
  const parsed = new DOMParser().parseFromString(value, "text/html");

  return (
    parsed.body.textContent?.replace(/\s+/g, " ").trim() ?? ""
  );
}

/**
 * Converts WordPress HTML into safe, structured React content blocks.
 *
 * WordPress page builders commonly wrap article content in deeply
 * nested div, section and other containers. This parser walks those
 * containers recursively instead of reading only direct body children.
 *
 * HTML is never injected directly into the page.
 */
function blocksFromHtml(value = ""): ArticleBlock[] {
  const parsed = new DOMParser().parseFromString(value, "text/html");
  const blocks: ArticleBlock[] = [];

  const cleanText = (text: string | null | undefined): string =>
    text?.replace(/\s+/g, " ").trim() ?? "";

  const addParagraph = (value: string | null | undefined) => {
    const text = cleanText(value);

    if (text) {
      blocks.push({
        type: "paragraph",
        text,
      });
    }
  };

  const addImage = (image: Element, caption?: string) => {
    const candidates = [
      image.getAttribute("src"),
      image.getAttribute("data-src"),
      image.getAttribute("data-lazy-src"),
      image.getAttribute("data-original"),
    ];

    const src = candidates.find(
      (candidate): candidate is string =>
        Boolean(candidate && /^https:\/\//i.test(candidate)),
    );

    if (!src) return;

    const alt = image.getAttribute("alt")?.trim() || "Article image";
    const cleanCaption = cleanText(caption);

    blocks.push({
      type: "image",
      src,
      alt,
      ...(cleanCaption ? { caption: cleanCaption } : {}),
    });
  };

  function visitElement(element: Element): void {
    const tag = element.tagName.toLowerCase();
    const text = cleanText(element.textContent);

    // Ignore non-article content.
    if (
      tag === "script" ||
      tag === "style" ||
      tag === "noscript" ||
      tag === "template"
    ) {
      return;
    }

    // Headings.
    if (tag === "h1" || tag === "h2" || tag === "h3") {
      if (text) {
        blocks.push({
          type: "heading",
          level: tag === "h3" ? 3 : 2,
          text,
        });
      }

      return;
    }

    // Paragraphs.
    if (tag === "p") {
      // Preserve an image if it has been placed inside a paragraph.
      if (element.querySelector("img")) {
        visitChildren(element);
      } else {
        addParagraph(element.textContent);
      }

      return;
    }

    // Ordered and unordered lists.
    if (tag === "ul" || tag === "ol") {
      const items = Array.from(element.children)
        .filter((child) => child.tagName.toLowerCase() === "li")
        .map((item) => cleanText(item.textContent))
        .filter(Boolean);

      if (items.length) {
        blocks.push({
          type: "list",
          items,
        });
      }

      return;
    }

    // Figures and captions.
    if (tag === "figure") {
      const image = element.querySelector("img");

      if (image) {
        const caption = element.querySelector("figcaption")?.textContent;
        addImage(image, caption);
      } else {
        visitChildren(element);
      }

      return;
    }

    // Standalone images.
    if (tag === "img") {
      addImage(element);
      return;
    }

    // Recursively inspect any other container.
    visitChildren(element);
  }

  function visitChildren(parent: ParentNode): void {
    let inlineText = "";

    const flushInlineText = () => {
      addParagraph(inlineText);
      inlineText = "";
    };

    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) {
        inlineText += ` ${node.textContent ?? ""} `;
        continue;
      }

      if (node.nodeType !== Node.ELEMENT_NODE) {
        continue;
      }

      const element = node as Element;
      const tag = element.tagName.toLowerCase();

      if (
        tag === "script" ||
        tag === "style" ||
        tag === "noscript" ||
        tag === "template"
      ) {
        continue;
      }

      const isStructuredBlock = [
        "h1",
        "h2",
        "h3",
        "p",
        "ul",
        "ol",
        "figure",
        "img",
      ].includes(tag);

      // Process structural blocks separately. Inline elements such as
      // strong, em, span and a are grouped into readable text instead.
      if (isStructuredBlock || element.children.length > 0) {
        flushInlineText();
        visitElement(element);
      } else {
        inlineText += ` ${element.textContent ?? ""} `;
      }
    }

    flushInlineText();
  }

  visitChildren(parsed.body);

  return blocks;
}

function mapWordPressPost(
  post: WordPressPost,
  categoryId: number,
): BlogArticle {
  const title = textFromHtml(post.title?.rendered);
  const excerpt = textFromHtml(post.excerpt?.rendered);
  const media = post._embedded?.["wp:featuredmedia"]?.[0];

  const category =
    post._embedded?.["wp:term"]
      ?.flat()
      .find(
        (term) =>
          term.id === categoryId &&
          term.taxonomy === "category",
      )?.name ?? "TS-Flow Insights";

  const image = post.yoast_head_json?.og_image?.[0]?.url;
  const body = blocksFromHtml(post.content?.rendered);

  const wordCount = body
    .map((block) =>
      block.type === "list"
        ? block.items.join(" ")
        : block.type === "image"
          ? ""
          : block.text,
    )
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;

  return {
    id: `wordpress-${post.id}`,
    slug: post.slug,
    title,
    excerpt,
    category,
    featuredImage: media?.source_url ?? image ?? "",
    imageAlt: media?.alt_text || title,
    publishedAt: post.date_gmt || post.date,
    readingTime: Math.max(1, Math.ceil(wordCount / 220)),
    status: "published",
    isPlaceholder: false,
    seo: {
      description: post.yoast_head_json?.description || excerpt,
      socialImage: image,
    },
    body,
  };
}

const endpoint = import.meta.env.VITE_WORDPRESS_API_URL?.replace(/\/$/, "");

const TS_FLOW_CATEGORY_SLUG = "ts-flow-insights";
const POSTS_PER_PAGE = 100;

/*
 * Resolve the WordPress category ID using its stable slug.
 *
 * The numeric ID is deliberately not hardcoded because WordPress
 * category IDs can change when a category is recreated or restored.
 */
let categoryIdPromise: Promise<number> | undefined;

async function resolveTsFlowCategoryId(): Promise<number> {
  if (!endpoint) {
    throw new Error("WordPress API URL is not configured.");
  }

  if (!categoryIdPromise) {
    const params = new URLSearchParams({
      slug: TS_FLOW_CATEGORY_SLUG,
      hide_empty: "false",
    });

    const request = (async () => {
      const response = await fetch(
        `${endpoint}/wp-json/wp/v2/categories?${params}`,
      );

      if (!response.ok) {
        throw new Error(
          `WordPress category lookup returned ${response.status}`,
        );
      }

      const categories =
        (await response.json()) as WordPressCategory[];

      const category = categories.find(
        (item) => item.slug === TS_FLOW_CATEGORY_SLUG,
      );

      if (!category) {
        throw new Error(
          `WordPress category "${TS_FLOW_CATEGORY_SLUG}" was not found.`,
        );
      }

      return category.id;
    })();

    categoryIdPromise = request.catch((error: unknown) => {
      // Allow a future request to retry if WordPress was temporarily unavailable.
      categoryIdPromise = undefined;
      throw error;
    });
  }

  return categoryIdPromise;
}

async function requestPublishedPosts(): Promise<BlogArticle[]> {
  if (!endpoint) return [];

  const categoryId = await resolveTsFlowCategoryId();
  const articles: BlogArticle[] = [];

  for (let page = 1; ; page++) {
    const params = new URLSearchParams({
      categories: String(categoryId),
      status: "publish",
      _embed: "1",
      per_page: String(POSTS_PER_PAGE),
      page: String(page),
      orderby: "date",
      order: "desc",
    });

    const response = await fetch(
      `${endpoint}/wp-json/wp/v2/posts?${params}`,
    );

    if (!response.ok) {
      throw new Error(`WordPress returned ${response.status}`);
    }

    const posts = (await response.json()) as WordPressPost[];

    articles.push(
      ...posts
        .filter(
          (post) =>
            post.status === "publish" &&
            post.categories?.includes(categoryId),
        )
        .map((post) => mapWordPressPost(post, categoryId))
        .filter((article) => article.slug && article.title),
    );

    const totalPages = Number(
      response.headers.get("X-WP-TotalPages"),
    );

    if (
      (Number.isFinite(totalPages) &&
        totalPages > 0 &&
        page >= totalPages) ||
      posts.length < POSTS_PER_PAGE
    ) {
      break;
    }
  }

  return articles.sort(
    (a, b) =>
      Date.parse(b.publishedAt ?? "") -
      Date.parse(a.publishedAt ?? ""),
  );
}

async function requestPublishedPost(
  slug: string,
): Promise<BlogArticle | undefined> {
  if (!endpoint) return undefined;

  const categoryId = await resolveTsFlowCategoryId();

  const params = new URLSearchParams({
    slug,
    categories: String(categoryId),
    status: "publish",
    _embed: "1",
    per_page: "1",
  });

  const response = await fetch(
    `${endpoint}/wp-json/wp/v2/posts?${params}`,
  );

  if (!response.ok) {
    throw new Error(
      `WordPress returned ${response.status} while looking up article "${slug}"`,
    );
  }

  const posts = (await response.json()) as WordPressPost[];

  const post = posts.find(
    (item) =>
      item.status === "publish" &&
      item.slug === slug &&
      item.categories?.includes(categoryId),
  );

  return post ? mapWordPressPost(post, categoryId) : undefined;
}

export const blogProvider: BlogProvider = {
  isConfigured: Boolean(endpoint),
  getArticles: requestPublishedPosts,
  getArticle: requestPublishedPost,
};
