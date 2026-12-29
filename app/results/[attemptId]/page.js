"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { getSupabaseBrowser } from "@/lib/supabase/browser";
import { loadTestManifest, loadAttemptResponses, validateManifestResponses, REVIEW_PAGE_SIZE } from "@/lib/tests/load-test.mjs";
import { useQuestionPage } from "@/lib/tests/use-question-page";
import { requireRows } from "@/lib/tests/pagination.mjs";
import SiteHeader from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Loader2,
  CheckCircle2,
  XCircle,
  MinusCircle,
  ArrowLeft,
  Bookmark,
} from "lucide-react";

export default function ResultsPage() {
  const supabase = getSupabaseBrowser();
  const router = useRouter();
  const { attemptId } = useParams();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(null);
  const [test, setTest] = useState(null);
  const [items, setItems] = useState([]); // lightweight ordered question IDs + responses
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState(null);
  const [retry, setRetry] = useState(0);
  const [bookmarkError, setBookmarkError] = useState(null);
  const [filter, setFilter] = useState("all"); // 'all' | 'incorrect' | 'unattempted' | 'correct'
  const [bookmarks, setBookmarks] = useState({});
  const [page, setPage] = useState(0);
  const pageSize = REVIEW_PAGE_SIZE;

  useEffect(() => {
    let alive = true;
    setLoading(true); setError(null); setAttempt(null); setTest(null);
    setListLoading(true); setListError(null); setItems([]); setPage(0); setFilter("all"); setBookmarks({});
    (async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) {
          router.replace("/auth");
          return;
        }

        const { data: at, error: aErr } = await supabase
          .from("test_attempts")
          .select("*, tests(*)")
          .eq("id", attemptId)
          .single();
        if (aErr) throw aErr;
        if (at.user_id !== user.id)
          throw new Error("Attempt does not belong to you.");
        if (at.status === "in_progress") {
          router.replace(`/attempt/${at.id}`);
          return;
        }
        if (!alive) return;
        setAttempt(at);
        setTest(at.tests);
        setLoading(false); // show the score regardless of review-query success

        try {

        const [questions, responses, bms] = await Promise.all([
          loadTestManifest(supabase, at.test_id, at.tests.total_questions),
          loadAttemptResponses(supabase, attemptId),
          requireRows(() => supabase.from("bookmarks").select("question_id").eq("user_id", user.id).order("question_id")),
        ]);
        validateManifestResponses(questions, responses);
        const respByQ = new Map(responses.map(r => [r.question_id, r]));
        if (!alive) return;
        setBookmarks(Object.fromEntries(bms.map(b => [b.question_id, true])));
        setItems(questions.map(q => ({ ...q, response: respByQ.get(q.id) })));
        } catch (e) {
          if (alive) setListError(e.message || String(e));
        } finally {
          if (alive) setListLoading(false);
        }
      } catch (e) {
        if (alive) { setError(e.message || String(e)); setLoading(false); }
      }
    })();
    return () => { alive = false; };
  }, [attemptId, router, supabase, retry]);

  async function toggleBookmark(questionId) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    setBookmarkError(null);
    if (bookmarks[questionId]) {
      const { error } = await supabase
        .from("bookmarks")
        .delete()
        .eq("user_id", user.id)
        .eq("question_id", questionId);
      if (error) { setBookmarkError(error.message); return; }
      setBookmarks((prev) => {
        const n = { ...prev };
        delete n[questionId];
        return n;
      });
    } else {
      const { error } = await supabase
        .from("bookmarks")
        .insert({ user_id: user.id, question_id: questionId });
      if (error) { setBookmarkError(error.message); return; }
      setBookmarks((prev) => ({ ...prev, [questionId]: true }));
    }
  }

  const filtered = useMemo(() => {
    if (filter === "all") return items;
    if (filter === "incorrect")
      return items.filter((i) => i.response?.is_correct === false);
    if (filter === "correct")
      return items.filter((i) => i.response?.is_correct === true);
    if (filter === "unattempted")
      return items.filter((i) => !i.response?.selected_option_id);
    return items;
  }, [items, filter]);

  const pageContent = useQuestionPage(supabase, filtered, page, pageSize, true)
  const respById = useMemo(() => new Map(items.map(item => [item.id, item.response])), [items])
  const reviewRows = pageContent.rows.map(q => ({ ...q, response: respById.get(q.id) }));

  if (loading)
    return (
      <div className="min-h-screen">
        <SiteHeader />
        <div className="p-16 flex justify-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading results…
        </div>
      </div>
    );
  if (error)
    return (
      <div className="min-h-screen">
        <SiteHeader />
        <div className="p-16 max-w-md mx-auto">
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
          <Button className="mt-4" onClick={() => setRetry(n => n + 1)}>Retry loading results</Button>
        </div>
      </div>
    );

  const total = (test?.total_questions || 0) * (test?.marks_per_question ?? 2);
  const accuracy =
    attempt.correct_count + attempt.incorrect_count > 0
      ? Math.round(
          (attempt.correct_count /
            (attempt.correct_count + attempt.incorrect_count)) *
            100,
        )
      : 0;
  const timeStr = attempt.time_taken_seconds
    ? `${Math.floor(attempt.time_taken_seconds / 60)}m ${attempt.time_taken_seconds % 60}s`
    : "—";

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <div className="container mx-auto px-4 py-8 max-w-4xl">
        <div className="mb-4">
          <Link
            href="/dashboard"
            className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
          >
            <ArrowLeft className="h-3 w-3" />
            Back to dashboard
          </Link>
        </div>

        {/* Score summary */}
        <Card className="mb-6">
          <CardContent className="pt-6">
            <div className="flex flex-wrap justify-between items-start gap-4">
              <div>
                <div className="text-xs uppercase text-muted-foreground">
                  Score
                </div>
                <div className="text-4xl font-bold">
                  {Number(attempt.score ?? 0)}{" "}
                  <span className="text-lg text-muted-foreground">
                    / {total}
                  </span>
                </div>
                <div className="text-sm text-muted-foreground mt-1">
                  {test?.title}
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                <Stat
                  label="Correct"
                  value={attempt.correct_count}
                  color="text-emerald-600"
                />
                <Stat
                  label="Incorrect"
                  value={attempt.incorrect_count}
                  color="text-rose-600"
                />
                <Stat
                  label="Unattempted"
                  value={attempt.unattempted_count}
                  color="text-muted-foreground"
                />
                <Stat label="Accuracy" value={`${accuracy}%`} />
              </div>
            </div>
            <div className="mt-4 text-xs text-muted-foreground">
              Time taken: {timeStr} of {test?.duration_minutes} min · Status:{" "}
              {attempt.status.replace("_", " ")}
            </div>
          </CardContent>
        </Card>

        {/* Filters and review are independently loaded; summary stays visible. */}
        {listLoading ? <div className="flex gap-2 items-center text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading question review…</div> :
        listError ? <Alert variant="destructive"><AlertDescription>{listError} <Button variant="outline" size="sm" onClick={() => setRetry(n => n + 1)}>Retry review</Button></AlertDescription></Alert> : <>
        {bookmarkError && <Alert variant="destructive" className="mb-4"><AlertDescription>Bookmark failed: {bookmarkError}</AlertDescription></Alert>}
        <div className="flex flex-wrap gap-2 mb-4">
          {[
            ["all", `All (${items.length})`],
            [
              "incorrect",
              `Incorrect (${items.filter((i) => i.response?.is_correct === false).length})`,
            ],
            [
              "unattempted",
              `Unattempted (${items.filter((i) => !i.response?.selected_option_id).length})`,
            ],
            [
              "correct",
              `Correct (${items.filter((i) => i.response?.is_correct === true).length})`,
            ],
          ].map(([val, lbl]) => (
            <Button
              key={val}
              variant={filter === val ? "default" : "outline"}
              size="sm"
              onClick={() => { setFilter(val); setPage(0); }}
            >
              {lbl}
            </Button>
          ))}
        </div>

        {/* Solution review */}
        {filtered.length > pageSize && (
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</Button>
            <span className="text-sm">Showing {page * pageSize + 1}–{Math.min((page + 1) * pageSize, filtered.length)} of {filtered.length}</span>
            <Button variant="outline" size="sm" disabled={(page + 1) * pageSize >= filtered.length} onClick={() => setPage(p => p + 1)}>Next</Button>
          </div>
        )}
        <div className="space-y-4">
          {pageContent.loading && <div className="flex gap-2 items-center text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading review page…</div>}
          {pageContent.error && <Alert variant="destructive"><AlertDescription>{pageContent.error} <Button variant="outline" size="sm" onClick={pageContent.retry}>Retry review page</Button></AlertDescription></Alert>}
          {!filtered.length && <div className="text-muted-foreground">No questions match this filter.</div>}
          {reviewRows.map((q) => {
            const selected = q.response?.selected_option_id;
            const correct = q.answer?.correct_option_id;
            const isDropped = q.answer_status === "dropped";
            const isCorrect = q.response?.is_correct;
            return (
              <Card
                key={q.id}
                className={
                  isCorrect === true
                    ? "border-emerald-300"
                    : isCorrect === false
                      ? "border-rose-300"
                      : ""
                }
              >
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-sm">
                      <span className="font-semibold">Q{q.seq}.</span>
                      {q.unit_name && (
                        <span className="text-xs text-muted-foreground ml-2">
                          {q.unit_name}
                          {q.topic_name ? ` • ${q.topic_name}` : ""}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {isDropped && (
                        <Badge variant="outline">Dropped · auto-correct</Badge>
                      )}
                      {q.is_negative_framing && (
                        <Badge variant="destructive" className="text-xs">
                          Neg. framing
                        </Badge>
                      )}
                      {isCorrect === true && (
                        <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                      )}
                      {isCorrect === false && (
                        <XCircle className="h-5 w-5 text-rose-600" />
                      )}
                      {isCorrect === null && !selected && (
                        <MinusCircle className="h-5 w-5 text-muted-foreground" />
                      )}
                      <button
                        onClick={() => toggleBookmark(q.id)}
                        title="Bookmark"
                      >
                        <Bookmark
                          className={`h-4 w-4 ${bookmarks[q.id] ? "fill-primary text-primary" : "text-muted-foreground"}`}
                        />
                      </button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {q.passage && (
                    <div className="text-xs bg-muted p-2 rounded">
                      <div className="font-semibold mb-1">
                        {q.passage.passage_label || "Passage"}
                      </div>
                      <div className="whitespace-pre-line">
                        {q.passage.passage_text}
                      </div>
                    </div>
                  )}
                  <div className="text-sm">{q.question_text}</div>

                  {q.statements.length > 0 && (
                    <ul className="space-y-1 border-l-2 border-primary/30 pl-3 text-sm">
                      {q.statements.map((s) => (
                        <li key={s.id}>
                          <span className="font-semibold mr-2">{s.label}.</span>
                          {s.text}
                        </li>
                      ))}
                    </ul>
                  )}
                  {q.match_items.length > 0 && (
                    <div className="grid grid-cols-2 gap-3 text-xs border-l-2 border-primary/30 pl-3">
                      <div>
                        <div className="font-semibold">List-I</div>
                        {q.match_items
                          .filter((m) => m.side === "left")
                          .map((m) => (
                            <div key={m.id}>
                              {m.label}. {m.text}
                            </div>
                          ))}
                      </div>
                      <div>
                        <div className="font-semibold">List-II</div>
                        {q.match_items
                          .filter((m) => m.side === "right")
                          .map((m) => (
                            <div key={m.id}>
                              {m.label}. {m.text}
                            </div>
                          ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5 text-sm">
                    {q.options.map((opt) => {
                      const isSel =
                        selected != null &&
                        String(selected) === String(opt.option_id);

                      const isCorr =
                        correct != null &&
                        String(correct) === String(opt.option_id);

                      let cls = "border-border";

                      if (isCorr) {
                        cls =
                          "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30";
                      } else if (isSel && !isCorr) {
                        cls = "border-rose-500 bg-rose-50 dark:bg-rose-950/30";
                      }

                      return (
                        <div
                          key={opt.id}
                          className={`px-3 py-2 rounded border ${cls}`}
                        >
                          <span className="font-semibold mr-2">
                            {opt.option_id}.
                          </span>

                          {opt.option_text}

                          {isSel && (
                            <Badge variant="outline" className="ml-2 text-xs">
                              Your answer
                            </Badge>
                          )}

                          {isCorr && (
                            <Badge className="ml-2 text-xs bg-emerald-600">
                              Correct
                            </Badge>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {q.explanation && (
                    <div className="text-sm bg-muted/50 p-3 rounded">
                      <div className="font-semibold text-xs uppercase text-muted-foreground mb-1">
                        Explanation
                      </div>
                      <div className="whitespace-pre-line">{q.explanation}</div>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
        </>}
      </div>
    </div>
  );
}

function Stat({ label, value, color = "" }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-xl font-bold ${color}`}>{value}</div>
    </div>
  );
}
