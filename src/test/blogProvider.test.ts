
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const categoryId = 155;

const categoryResponse = {
  id: categoryId,
  slug: "ts-flow-insights",
  name: "TS-Flow-Insights",
};

const publishedPost = {
  id: 22066,
  slug: "business-problems-e-invoicing-nigeria",
  status: "publish",
  date: "2026-12-11T15:48:20",
  date_gmt: "2026-12-11T15:48:20",
  categories: [26, 53, 28, categoryId],
  title: {
    rendered: "What Business Problem Does E-Invoicing Solve in Nigeria?",
  },
  excerpt: {
    rendered: "<p>Practical <strong>guidance</strong>.</p>",
  },
  content: {
    rendered:
      "<h2>Plan ahead</h2><p>Keep a clear view.</p><ul><li>Review invoices</li><li>Track payments</li></ul><figure><img src=\"https://teamsource.net/photo.jpg\" alt=\"Ledger\"/><figcaption>Example ledger</figcaption></figure>",
  },
  _embedded: {
    "wp:term": [[
      { id: 26, name: "BUSINESS", taxonomy: "category" },
      { id: categoryId, name: "TS-Flow-Insights", taxonomy: "category" },
    ], []],
    "wp:featuredmedia": [{
      source_url: "https://teamsource.net/featured.jpg",
      alt_text: "Invoice dashboard",
    }],
  },
  yoast_head_json: {
    description: "Learn about e-invoicing in Nigeria.",
    og_image: [{
      url: "https://teamsource.net/featured.jpg",
    }],
  },
};

function response(posts: unknown[], totalPages = 1) {
  return {
    ok: true,
    headers: new Headers({
      "X-WP-TotalPages": String(totalPages),
    }),
    json: async () => posts,
  };
}

describe("WordPress blog provider", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_WORDPRESS_API_URL", "https://teamsource.net/");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("resolves the TS-Flow category by slug and loads its published posts", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response([categoryResponse]))
      .mockResolvedValueOnce(response([
        publishedPost,
        { ...publishedPost, id: 22067, slug: "other", categories: [26] },
        { ...publishedPost, id: 22068, slug: "draft", status: "draft" },
      ]));

    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();

    const { blogProvider } = await import("@/lib/blog-provider");
    const articles = await blogProvider.getArticles();

    const categoryUrl = new URL(fetchMock.mock.calls[0][0] as string);
    const postsUrl = new URL(fetchMock.mock.calls[1][0] as string);

    expect(categoryUrl.pathname).toBe("/wp-json/wp/v2/categories");
    expect(categoryUrl.searchParams.get("slug")).toBe("ts-flow-insights");

    expect(postsUrl.pathname).toBe("/wp-json/wp/v2/posts");
    expect(postsUrl.searchParams.get("categories")).toBe("155");
    expect(postsUrl.searchParams.get("status")).toBe("publish");
    expect(postsUrl.searchParams.get("_embed")).toBe("1");

    expect(articles).toHaveLength(1);
    expect(articles[0]).toMatchObject({
      id: "wordpress-22066",
      slug: "business-problems-e-invoicing-nigeria",
      title: "What Business Problem Does E-Invoicing Solve in Nigeria?",
      excerpt: "Practical guidance.",
      category: "TS-Flow-Insights",
      featuredImage: "https://teamsource.net/featured.jpg",
      imageAlt: "Invoice dashboard",
      publishedAt: "2026-12-11T15:48:20",
      status: "published",
      isPlaceholder: false,
    });

    expect(articles[0].body).toEqual([
      { type: "heading", level: 2, text: "Plan ahead" },
      { type: "paragraph", text: "Keep a clear view." },
      { type: "list", items: ["Review invoices", "Track payments"] },
      {
        type: "image",
        src: "https://teamsource.net/photo.jpg",
        alt: "Ledger",
        caption: "Example ledger",
      },
    ]);
  });

  it("uses the resolved category when looking up an individual article", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response([categoryResponse]))
      .mockResolvedValueOnce(response([publishedPost]));

    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();

    const { blogProvider } = await import("@/lib/blog-provider");
    const article = await blogProvider.getArticle(
      "business-problems-e-invoicing-nigeria",
    );

    expect(article?.id).toBe("wordpress-22066");
    expect(article?.title).toBe(
      "What Business Problem Does E-Invoicing Solve in Nigeria?",
    );

    const detailUrl = new URL(fetchMock.mock.calls[1][0] as string);
    expect(detailUrl.searchParams.get("slug"))
      .toBe("business-problems-e-invoicing-nigeria");
    expect(detailUrl.searchParams.get("categories")).toBe("155");
  });

  it("loads every page and keeps the newest articles first", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      ...publishedPost,
      id: index + 1,
      slug: `article-${index + 1}`,
      date_gmt: `2026-11-${String(25 - Math.floor(index / 10)).padStart(2, "0")}T10:00:00`,
    }));

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response([categoryResponse]))
      .mockResolvedValueOnce(response(firstPage, 2))
      .mockResolvedValueOnce(response([{
        ...publishedPost,
        id: 101,
        slug: "older-article",
        date_gmt: "2026-10-25T10:00:00",
      }], 2));

    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();

    const { blogProvider } = await import("@/lib/blog-provider");
    const articles = await blogProvider.getArticles();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(new URL(fetchMock.mock.calls[1][0] as string).searchParams.get("page"))
      .toBe("1");
    expect(new URL(fetchMock.mock.calls[2][0] as string).searchParams.get("page"))
      .toBe("2");

    expect(articles).toHaveLength(101);
    expect(articles[0].publishedAt).toBe("2026-11-25T10:00:00");
    expect(articles.at(-1)?.slug).toBe("older-article");
  });

  it("reports a missing WordPress category instead of silently showing an empty blog", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response([]));

    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();

    const { blogProvider } = await import("@/lib/blog-provider");

    await expect(blogProvider.getArticles())
      .rejects.toThrow('WordPress category "ts-flow-insights" was not found.');
  });
});
