
import { useEffect, useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { blogProvider } from "@/lib/blog-provider";
import { BlogCard } from "@/components/blog/BlogCard";

type InsightsSectionProps = {
  view?: "home" | "archive";
};

const PAGE_SIZE = 9;

export function InsightsSection({ view = "home" }: InsightsSectionProps) {
  const isArchive = view === "archive";
  const [page, setPage] = useState(1);

  const {
    data: articles = [],
    isPending,
    isError,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ["blog", "articles"],
    queryFn: () => blogProvider.getArticles(),
  });

  const totalPages = Math.max(1, Math.ceil(articles.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);

  useEffect(() => {
    setPage(1);
  }, [articles.length]);

  const visibleArticles = isArchive
    ? articles.slice(
      (currentPage - 1) * PAGE_SIZE,
      currentPage * PAGE_SIZE,
    )
    : articles.slice(0, 3);

  return (
    <section
      className="editorial insights"
      id="insights"
      aria-labelledby="insights-title"
    >
      <div className="shell">
        <div className="editorial-heading">
          <div>
            <p className="eyebrow">
              {isArchive ? "TS-Flow journal" : "Insights & blog"}
            </p>
            <h2 id="insights-title">
              {isArchive
                ? "Explore our latest insights."
                : "Insights that help your business move forward."}
            </h2>
          </div>

          <p>
            Explore practical guidance on electronic invoicing,
            business operations and digital compliance.
          </p>
        </div>

        {isPending ? (
          <p className="blog-state" role="status">
            Loading published articles…
          </p>
        ) : isError ? (
          <div className="blog-state" role="alert">
            <p>
              Insights are temporarily unavailable. Please try again.
            </p>
            <button
              type="button"
              className="insights-retry"
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              {isFetching ? "Retrying…" : "Try again"}
            </button>
          </div>
        ) : !blogProvider.isConfigured ? (
          <p className="blog-state" role="status">
            WordPress publishing is not configured.
          </p>
        ) : articles.length > 0 ? (
          <>
            {isArchive && (
              <p className="insights-count" aria-live="polite">
                Showing{" "}
                {(currentPage - 1) * PAGE_SIZE + 1}
                {"–"}
                {Math.min(currentPage * PAGE_SIZE, articles.length)}
                {" "}of {articles.length} published articles
              </p>
            )}

            <div className="blog-grid">
              {visibleArticles.map((article) => (
                <BlogCard key={article.id} article={article} />
              ))}
            </div>

            {isArchive && totalPages > 1 && (
              <nav
                className="insights-pagination"
                aria-label="Article pagination"
              >
                <button
                  type="button"
                  onClick={() =>
                    setPage((previous) => Math.max(1, previous - 1))
                  }
                  disabled={currentPage === 1}
                >
                  <ChevronLeft size={16} />
                  Previous
                </button>

                <span aria-live="polite">
                  Page {currentPage} of {totalPages}
                </span>

                <button
                  type="button"
                  onClick={() =>
                    setPage((previous) =>
                      Math.min(totalPages, previous + 1),
                    )
                  }
                  disabled={currentPage === totalPages}
                >
                  Next
                  <ChevronRight size={16} />
                </button>
              </nav>
            )}
          </>
        ) : (
          <p className="blog-state" role="status">
            No articles have been published in the TS-Flow Insights
            category yet. New articles published through TeamSource
            WordPress will appear here.
          </p>
        )}

        {!isArchive && (
          <div className="insights-actions">
            <Link to="/insights" className="home-btn secondary">
              View All Articles <ArrowRight size={15} />
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}
