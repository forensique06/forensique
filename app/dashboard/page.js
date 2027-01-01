"use client";

import { useEffect, useState, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { getSupabaseBrowser } from "@/lib/supabase/browser";
import { fetchAllRows } from "@/lib/tests/pagination.mjs";
import { isOwnCustomTest, splitDashboardTests } from "@/lib/tests/dashboard-tests.mjs";
import { getCurrentSubscription } from "@/lib/subscriptions/presentation.mjs";
import { paperRangeLabel } from "@/lib/tests/paper-range.mjs";
import PerformanceOverview from "@/components/performance-overview";
import { useDashboardInsights } from "@/hooks/use-dashboard-insights";
import { customAttemptStats, examDate, filterOfficial, filterCustom, isCompleted, MONTHS, validateRename } from "@/lib/dashboard/presentation.mjs";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import SiteHeader from "@/components/site-header";
import SiteFooter from "@/components/site-footer";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Loader2,
  PlayCircle,
  RotateCw,
  ClipboardCheck,
  Sparkles,
  XCircle,
  CheckCircle2,
  Trash2,
  Clock3,
  CalendarDays,
  CircleX,
  Circle,
  RotateCcw,
  Pencil,
} from "lucide-react";

function formatAttemptDate(dateValue) {
  if (!dateValue) return "—";

  const date = new Date(dateValue);

  return {
    date: date.toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }),
    time: date.toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
    }),
  };
}

function getAccuracy(correct, incorrect) {
  const attempted = correct + incorrect;

  if (attempted === 0) return 0;

  return Math.round((correct / attempted) * 100);
}

function AttemptStat({ icon: Icon, value, label, className = "" }) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <Icon className="h-4 w-4 shrink-0" />
      <span className="font-medium tabular-nums">{value}</span>
      <span className="text-muted-foreground">{label}</span>
    </div>
  );
}

function DeleteConfirmation({ test, deleting, onCancel, onConfirm }) {
  if (!test) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 backdrop-blur-[2px]">
      <Card className="w-full max-w-md shadow-xl">
        <CardHeader>
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-destructive/10">
              <Trash2 className="h-5 w-5 text-destructive" />
            </div>

            <div className="min-w-0">
              <CardTitle className="text-base">Delete custom test?</CardTitle>
              <CardDescription className="mt-1">
                This action cannot be undone.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          <div className="rounded-md border border-border bg-muted/40 p-3">
            <p className="font-medium text-sm break-words">{test.title}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {test.total_questions} questions · {test.duration_minutes} min
            </p>
          </div>

          <p className="mt-4 text-sm text-muted-foreground leading-relaxed">
            Deleting this custom test will permanently remove the test and its
            attempt history.
          </p>

          <div className="mt-6 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onCancel}
              disabled={deleting}
            >
              Cancel
            </Button>

            <Button
              type="button"
              variant="destructive"
              onClick={onConfirm}
              disabled={deleting}
              className="gap-2"
            >
              {deleting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              {deleting ? "Deleting…" : "Delete test"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

const initialOfficial = { search: "", year: "", month: "", access: "", sort: "newest" };
const initialCustom = { search: "", unit: "", sort: "newest" };

function FilterSelect({ label, value, onChange, options, disabled }) {
  return <select aria-label={label} value={value} onChange={e => onChange(e.target.value)} disabled={disabled}
    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    {options.map(([val, text]) => <option key={val} value={val}>{text}</option>)}
  </select>;
}
function ViewAll({ count, pageSize, expanded, onChange, label }) {
  if (count <= pageSize) return null;
  return <div className="mt-4 flex justify-center">
    <Button variant="outline" onClick={() => onChange(!expanded)} aria-expanded={expanded}>
      {expanded ? "Show less" : "View all " + count + " " + label}
    </Button>
  </div>;
}

function DashboardInner() {
  const supabase = getSupabaseBrowser();
  const router = useRouter();
  const params = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [tests, setTests] = useState([]);
  const [attempts, setAttempts] = useState([]);
  const [subscription, setSubscription] = useState(null);

  const [starting, setStarting] = useState(null);
  const [attemptsError, setAttemptsError] = useState(false);
  const [testsLoadError, setTestsLoadError] = useState(false);
  const [insightsRevision, setInsightsRevision] = useState(0);
  const { insights, insightsError, retryInsights } = useDashboardInsights(supabase, user?.id, false, insightsRevision);
  const [officialFilters, setOfficialFilters] = useState(initialOfficial);
  const [customFilters, setCustomFilters] = useState(initialCustom);
  const [allOfficial, setAllOfficial] = useState(false);
  const [allCustom, setAllCustom] = useState(false);
  const [allRecent, setAllRecent] = useState(false);
  const [renameTarget, setRenameTarget] = useState(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState(null);
  function changeOfficial(key, value) { setOfficialFilters(f => ({ ...f, [key]: value })); setAllOfficial(false); }
  function changeCustom(key, value) { setCustomFilters(f => ({ ...f, [key]: value })); setAllCustom(false); }

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  const showUpgraded = params.get("upgraded") === "1";

  useEffect(() => {
    (async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!user) {
          router.replace("/auth");
          return;
        }

        setUser(user);

        const [{ data: prof }, { data: ts, error: testsError }, { data: at, error: attemptsLoadError }, { data: subs }] =
          await Promise.all([
            supabase
              .from("profiles")
              .select("*")
              .eq("id", user.id)
              .maybeSingle(),

            fetchAllRows(() => supabase
              .from("tests")
              .select(
                "id, test_id, title, test_type, total_questions, duration_minutes, marks_per_question, is_premium, is_user_generated, created_by, status, created_at, paper_range",
              )
              .eq("status", "published")
              .or(`is_user_generated.eq.false,created_by.eq.${user.id}`)
              .order("created_at", { ascending: false }).order("id")),

            fetchAllRows(() => supabase
              .from("test_attempts")
              .select(
                `
                id,
                status,
                started_at,
                submitted_at,
                score,
                correct_count,
                incorrect_count,
                unattempted_count,
                time_taken_seconds,
                test_id,
                tests(
                  id,
                  title,
                  total_questions,
                  duration_minutes,
                  marks_per_question,
                  test_type,
                  is_user_generated,
                  created_by
                )
              `,
              )
              .eq("user_id", user.id)
              .order("started_at", { ascending: false }).order("id")),

            supabase
              .from("subscriptions")
              .select("*, plans(name, price_paise, features, billing_type)")
              .eq("user_id", user.id)
              .in("status", ["active", "past_due"])
              .order("created_at", { ascending: false }),
          ]);

        setProfile(prof);

        // Preserve public exam-date sorting; custom tests are sorted separately.
        if (testsError) {
          setTestsLoadError(true);
          setDeleteError("Unable to load tests: " + testsError.message);
        } else {
          setTests(ts || []);
        }

        if (attemptsLoadError) setAttemptsError(true);
        else setAttempts(at || []);
        setSubscription(getCurrentSubscription(subs));
      } catch (error) {
        console.error("Dashboard loading failed:", error);
        setAttemptsError(true);
        setTestsLoadError(true);
      } finally {
        setLoading(false);
      }
    })();
  }, [supabase, router]);

  async function startAttempt(testId) {
    setStarting(testId);

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        throw new Error("Your session has expired. Please sign in again.");
      }

      const res = await fetch("/api/attempt/create", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ test_id: testId }),
      });

      const j = await res.json();

      if (!res.ok) {
        throw new Error(j.error || "Failed to start attempt");
      }

      router.push(`/attempt/${j.attempt_id}`);
    } catch (e) {
      console.error(e);
      window.alert(e.message || "Failed to start attempt");
      setStarting(null);
    }
  }

  async function deleteCustomTest() {
    if (!deleteTarget || !user) return;

    setDeleteBusy(true);
    setDeleteError(null);

    try {
      /*
       * The RLS policy on public.tests is the final authorization layer.
       * These filters also make the intent explicit on the client:
       * - custom test
       * - user generated
       * - created by the current user
       */
      const { error } = await supabase
        .from("tests")
        .delete()
        .eq("id", deleteTarget.id)
        .eq("test_type", "custom")
        .eq("is_user_generated", true)
        .eq("created_by", user.id);

      if (error) {
        throw error;
      }

      /*
       * Remove the test from the UI immediately.
       */
      setTests((current) =>
        current.filter((test) => test.id !== deleteTarget.id),
      );

      /*
       * Because test_attempts now uses ON DELETE CASCADE,
       * associated attempt rows are removed by PostgreSQL as well.
       * Removing them locally keeps the dashboard immediately consistent.
       */
      setAttempts((current) =>
        current.filter((attempt) => attempt.test_id !== deleteTarget.id),
      );

      setDeleteTarget(null);
      setInsightsRevision(v => v + 1);
    } catch (error) {
      console.error("Delete custom test failed:", error);

      setDeleteError(error.message || "Failed to delete the custom test.");
    } finally {
      setDeleteBusy(false);
    }
  }

  async function saveRename(event) {
    event.preventDefault();
    if (!renameTarget || renameBusy) return;
    const title = validateRename(renameTarget.id, renameTitle);
    if (!title) { setRenameError("Enter a title of 1–120 characters."); return; }
    setRenameBusy(true); setRenameError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Your session has expired. Please sign in again.");
      const res = await fetch("/api/custom-test/rename", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
        body: JSON.stringify({ test_id: renameTarget.id, title }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to rename test.");
      setTests(current => current.map(t => t.id === data.id ? { ...t, title: data.title } : t));
      setAttempts(current => current.map(a => a.test_id === data.id && a.tests ? { ...a, tests: { ...a.tests, title: data.title } } : a));
      setRenameTarget(null);
    } catch (e) { setRenameError(e.message || "Unable to rename test."); }
    finally { setRenameBusy(false); }
  }

  if (loading) {
    return (
      <>
        <SiteHeader />

        <div className="p-16 flex items-center justify-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading dashboard…
        </div>
      </>
    );
  }

  const inProgress = attempts.filter(
    (attempt) => attempt.status === "in_progress" && attempt.tests,
  );

  /*
   * IMPORTANT:
   * Only display submitted attempts whose parent test still exists.
   *
   * This prevents old/orphaned custom-test attempts from appearing in
   * Recent Attempts even if there is stale data somewhere.
   */
  const submitted = attempts.filter(
    (attempt) => isCompleted(attempt) && attempt.tests,
  ).sort((a,b) => (Date.parse(b.submitted_at || b.started_at) || 0) - (Date.parse(a.submitted_at || a.started_at) || 0));

  // Only plans with the `tests` entitlement unlock premium tests and the
  // custom-test builder. Notes-only subscriptions must not unlock test content.
  const isTestEntitled =
    profile?.role === "admin" ||
    (subscription &&
      subscription.status === "active" &&
      new Date(subscription.expires_at) > new Date() &&
      subscription.plans?.features?.tests === true);

  const { availableTests, myCustomTests } = splitDashboardTests(tests, user?.id);

  const officialMatches = filterOfficial(availableTests, officialFilters);
  const customMatches = filterCustom(myCustomTests, { ...customFilters, unit: insights ? customFilters.unit : "" }, insights?.customUnits);
  const years = [...new Set(availableTests.map(t => examDate(t).year).filter(Boolean))].sort((a,b)=>b-a);
  const months = [...new Set(availableTests.map(t => examDate(t).month).filter(Boolean))].sort((a,b)=>a-b);
  const stats = customAttemptStats(attempts);
  function renderTestCard(test) {
    const gated = test.is_premium && !isTestEntitled;
    const ownCustomTest = isOwnCustomTest(test, user?.id);
    return (
      <Card key={test.id} className={gated ? "opacity-70" : ""}>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <CardTitle className="text-base break-words">
                {test.title}
              </CardTitle>

              <CardDescription>
                {test.total_questions} questions ·{" "}
                {test.duration_minutes} min ·{" "}
                {test.test_type.replace("_", " ")}
              </CardDescription>
              {ownCustomTest && <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                <p>Created {formatAttemptDate(test.created_at).date || "—"}</p>
                {paperRangeLabel(test.paper_range) && <p className="flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden="true"/><span>{paperRangeLabel(test.paper_range)}</span></p>}
                {insights && <p>{(insights.units || []).filter(u => insights.customUnits[test.id]?.includes(u.id)).map(u => u.name).join(", ") || "Units unavailable"}</p>}
                <p>{attemptsError ? "Attempt history unavailable" : `Completed attempts: ${stats.get(test.id)?.count || 0} · Best score: ${stats.get(test.id)?.best == null ? "—" : stats.get(test.id).best + " / " + (test.total_questions * (test.marks_per_question ?? 2))}`}</p>
              </div>}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {!test.is_premium && (
                <Badge variant="secondary">Free</Badge>
              )}

              {test.is_premium && (
                <Badge variant="outline">Premium</Badge>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent>
          <div className="flex flex-wrap gap-2">
            {gated ? (
              <Link href="/pricing" className="flex-1">
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                >
                  Subscribe to unlock
                </Button>
              </Link>
            ) : (
              <Button
                size="sm"
                onClick={() => startAttempt(test.id)}
                disabled={starting === test.id}
                className="gap-2 flex-1"
              >
                {starting === test.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <PlayCircle className="h-4 w-4" />
                )}
                Start attempt
              </Button>
            )}

            {ownCustomTest && <>
              <Button type="button" size="sm" variant="outline" aria-label={`Rename ${test.title}`} title="Rename custom test"
                onClick={() => { setRenameTarget(test); setRenameTitle(test.title); setRenameError(null); }}>
                <Pencil className="h-4 w-4" /><span className="hidden sm:inline ml-1">Rename</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={() => {
                  setDeleteError(null);
                  setDeleteTarget(test);
                }}
                className="gap-2"
                aria-label={`Delete ${test.title}`}
                title="Delete custom test"
              >
                <Trash2 className="h-4 w-4" />
                <span className="hidden sm:inline">Delete</span>
              </Button>
            </>}
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <SiteHeader />

      <main className="container mx-auto px-4 py-8 max-w-6xl">
        <div className="flex justify-between items-start mb-6 flex-wrap gap-2">
          <div>
            <h1 className="text-2xl font-bold">
              Welcome back
              {profile?.full_name ? `, ${profile.full_name.split(" ")[0]}` : ""}
              .
            </h1>

            <p className="text-sm text-muted-foreground">
              UGC NET/JRF Forensic Science Paper II
            </p>
          </div>


        </div>

        {showUpgraded && (
          <Alert className="mb-6 border-emerald-500">
            <AlertDescription>
              Payment received. Your subscription is being activated.{" "}
              <Link className="underline font-medium" href="/subscription">View subscription</Link>
              {" "}for its latest status.
            </AlertDescription>
          </Alert>
        )}

        {deleteError && (
          <Alert variant="destructive" className="mb-6">
            <AlertDescription className="flex items-center justify-between gap-4">
              <span>{deleteError}</span>

              <button
                type="button"
                onClick={() => setDeleteError(null)}
                className="shrink-0 opacity-70 hover:opacity-100"
                aria-label="Dismiss error"
              >
                <XCircle className="h-4 w-4" />
              </button>
            </AlertDescription>
          </Alert>
        )}

        <PerformanceOverview attempts={attempts} coverage={insights?.coverage} attemptsError={attemptsError}
          insightsError={insightsError} onRetry={retryInsights}/>
        {attemptsError && <Alert variant="destructive" className="mb-6"><AlertDescription>Attempt history could not be loaded. Reload the page to try again.</AlertDescription></Alert>}
        {/* CONTINUE WHERE YOU LEFT OFF */}
        {inProgress.length > 0 && (
          <div className="mb-8">
            <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-2">
              Continue where you left off
            </h2>

            <div className="grid gap-3 md:grid-cols-2">
              {inProgress.map((attempt) => {
                const total = Number(attempt.tests.total_questions || 0);
                const known = insights && Object.hasOwn(insights.progress, attempt.id);
                const answered = known ? Math.min(total, insights.progress[attempt.id]) : null;
                const percent = answered == null || !total ? 0 : Math.round(answered * 100 / total);
                return <Card key={attempt.id}>
                  <CardContent className="pt-6">
                    <div className="flex justify-between items-start gap-3">
                      <div className="min-w-0">
                        <div className="font-medium break-words">{attempt.tests.title}</div>
                        <div className="text-xs text-muted-foreground mt-1">Started {formatAttemptDate(attempt.started_at).date}</div>
                      </div>
                      <Link href={`/attempt/${attempt.id}`}><Button size="sm" className="gap-1"><RotateCw className="h-4 w-4"/> Resume</Button></Link>
                    </div>
                    {known ? <div className="mt-4">
                      <div className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground mb-2">
                        <span>{answered} / {total} answered · {total - answered} remaining</span><span>{percent}%</span>
                      </div>
                      <div role="progressbar" aria-label="Questions answered" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-2 rounded-full bg-muted overflow-hidden">
                        <div className="h-full rounded-full bg-primary" style={{ width: percent + "%" }}/>
                      </div>
                    </div> : <p className="mt-3 text-xs text-muted-foreground">{insightsError ? "Progress unavailable" : "Loading progress…"}</p>}
                  </CardContent>
                </Card>;
              })}
            </div>
          </div>
        )}

        {/* AVAILABLE TESTS */}
        <section aria-labelledby="available-tests-heading" className="mb-10">
          <div className="flex items-center justify-between mb-3">
            <h2 id="available-tests-heading" className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
              Available tests
            </h2>
          </div>

          <div className="flex flex-col gap-3 mb-4">
            <Input aria-label="Search available tests" placeholder="Search available tests…" value={officialFilters.search} onChange={e => changeOfficial("search", e.target.value)}/>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <FilterSelect label="Exam year" value={officialFilters.year} onChange={v=>changeOfficial("year",v)} options={[["","All years"],...years.map(y=>[String(y),String(y)])]}/>
              <FilterSelect label="Exam session" value={officialFilters.month} onChange={v=>changeOfficial("month",v)} options={[["","All sessions"],...months.map(m=>[String(m),MONTHS[m-1]])]}/>
              <FilterSelect label="Test access" value={officialFilters.access} onChange={v=>changeOfficial("access",v)} options={[["","All access"],["free","Free"],["premium","Premium"]]}/>
              <FilterSelect label="Sort available tests" value={officialFilters.sort} onChange={v=>changeOfficial("sort",v)} options={[["newest","Newest first"],["oldest","Oldest first"]]}/>
            </div>
            <div className="flex justify-between items-center text-xs text-muted-foreground"><span>{officialMatches.length} of {availableTests.length} tests</span><button className="underline" onClick={()=>{setOfficialFilters(initialOfficial);setAllOfficial(false);}}>Clear filters</button></div>
          </div>
          {testsLoadError ? <p className="text-sm text-muted-foreground">Available tests could not be loaded.</p> : availableTests.length === 0 ? (
            <Card>
              <CardContent className="pt-6 text-center text-sm text-muted-foreground">
                No tests published yet.
                {profile?.role === "admin" ? (
                  <>
                    {" "}
                    Head to{" "}
                    <Link
                      className="underline text-primary"
                      href="/admin/import"
                    >
                      Admin → Import
                    </Link>{" "}
                    to import the sample UGC NET FS 2025 June paper.
                  </>
                ) : (
                  " Check back soon."
                )}
              </CardContent>
            </Card>
          ) : officialMatches.length === 0 ? <Card><CardContent className="pt-6 text-center text-sm text-muted-foreground">No tests match your filters.</CardContent></Card> : (
            <div className="grid gap-3 md:grid-cols-2">
              {(allOfficial ? officialMatches : officialMatches.slice(0,6)).map(renderTestCard)}
            </div>
          )}
          <ViewAll count={officialMatches.length} pageSize={6} expanded={allOfficial} onChange={setAllOfficial} label="available tests"/>
        </section>

        {/* MY CUSTOM TESTS */}
        <section aria-labelledby="my-custom-tests-heading" className="mb-10">
          <div className="flex items-center justify-between mb-3">
            <h2 id="my-custom-tests-heading" className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
              My custom tests
            </h2>
            {isTestEntitled ? (
              <Link
                href="/custom-test"
                className="inline-flex items-center gap-1 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 px-3 py-2 text-xs font-medium"
              >
                <Sparkles className="h-3 w-3" />
                Build a custom test
              </Link>
            ) : (
              <Link
                href="/pricing"
                className="text-xs text-primary hover:underline inline-flex items-center gap-1"
              >
                <Sparkles className="h-3 w-3" />
                Custom test · Premium
              </Link>
            )}
          </div>
          <div className="flex flex-col gap-3 mb-4">
            <Input aria-label="Search custom tests" placeholder="Search custom tests…" value={customFilters.search} onChange={e=>changeCustom("search",e.target.value)}/>
            <div className="grid grid-cols-2 gap-2">
              <FilterSelect label="Custom test unit" value={customFilters.unit} onChange={v=>changeCustom("unit",v)} disabled={!insights} options={[["","All units"],...(insights?.units || []).map(u=>[u.id,u.name])]}/>
              <FilterSelect label="Sort custom tests" value={customFilters.sort} onChange={v=>changeCustom("sort",v)} options={[["newest","Newest first"],["oldest","Oldest first"]]}/>
            </div>
            <div className="flex justify-between items-center text-xs text-muted-foreground"><span>{customMatches.length} of {myCustomTests.length} tests</span><button className="underline" onClick={()=>{setCustomFilters(initialCustom);setAllCustom(false);}}>Clear filters</button></div>
            {insightsError && <p className="text-xs text-muted-foreground">Unit filter temporarily unavailable.</p>}
          </div>
          {testsLoadError ? <p className="text-sm text-muted-foreground">Custom tests could not be loaded.</p> : myCustomTests.length === 0 ? (
            <Card>
              <CardContent className="pt-6 text-center text-sm text-muted-foreground">
                No custom tests yet.
              </CardContent>
            </Card>
          ) : customMatches.length === 0 ? <Card><CardContent className="pt-6 text-center text-sm text-muted-foreground">No custom tests match your filters.</CardContent></Card> : (
            <div className="grid gap-3 md:grid-cols-2">
              {(allCustom ? customMatches : customMatches.slice(0,6)).map(renderTestCard)}
            </div>
          )}
          <ViewAll count={customMatches.length} pageSize={6} expanded={allCustom} onChange={setAllCustom} label="custom tests"/>
        </section>

        {/* RECENT ATTEMPTS */}
        {submitted.length > 0 && (
          <section aria-labelledby="recent-attempts-heading">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 id="recent-attempts-heading" className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
                  Recent attempts
                </h2>

                <p className="text-xs text-muted-foreground mt-1">
                  Your latest completed test attempts
                </p>
              </div>
            </div>

            <div className="space-y-3">
              {(allRecent ? submitted : submitted.slice(0,5)).map((attempt) => {
                const correct = Number(attempt.correct_count ?? 0);

                const incorrect = Number(attempt.incorrect_count ?? 0);

                const unattempted = Number(attempt.unattempted_count ?? 0);

                const accuracy = getAccuracy(correct, incorrect);

                const totalQuestions = Number(
                  attempt.tests?.total_questions ?? 0,
                );

                const marksPerQuestion = Number(
                  attempt.tests?.marks_per_question ?? 2,
                );

                const maxScore = totalQuestions * marksPerQuestion;

                const score = Number(attempt.score ?? 0);

                const dateTime = formatAttemptDate(
                  attempt.submitted_at || attempt.started_at,
                );

                const isCustom =
                  attempt.tests?.is_user_generated === true ||
                  attempt.tests?.test_type === "custom";

                return (
                  <Card
                    key={attempt.id}
                    className="overflow-hidden transition-shadow hover:shadow-sm"
                  >
                    <CardContent className="p-0">
                      <div className="p-5">
                        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                          {/* LEFT SIDE */}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="font-semibold text-base leading-snug">
                                {attempt.tests?.title}
                              </h3>

                              {isCustom && (
                                <Badge
                                  variant="secondary"
                                  className="text-[11px]"
                                >
                                  Custom
                                </Badge>
                              )}
                            </div>

                            {/* DATE / TIME */}
                            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                              <span className="inline-flex items-center gap-1.5">
                                <CalendarDays className="h-3.5 w-3.5" />
                                {dateTime.date}
                              </span>

                              <span className="inline-flex items-center gap-1.5">
                                <Clock3 className="h-3.5 w-3.5" />
                                {dateTime.time}
                              </span>

                              {attempt.time_taken_seconds != null && (
                                <span>
                                  Time taken:{" "}
                                  {Math.floor(
                                    Number(attempt.time_taken_seconds) / 60,
                                  )}
                                  min
                                </span>
                              )}
                            </div>

                            {/* PERFORMANCE STATS */}
                            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3 text-sm">
                              <AttemptStat
                                icon={CheckCircle2}
                                value={correct}
                                label="Correct"
                                className="text-emerald-600"
                              />

                              <AttemptStat
                                icon={CircleX}
                                value={incorrect}
                                label="Incorrect"
                                className="text-rose-600"
                              />

                              <AttemptStat
                                icon={Circle}
                                value={unattempted}
                                label="Unattempted"
                                className="text-muted-foreground"
                              />

                              <div className="h-4 w-px bg-border hidden sm:block" />

                              <div className="text-sm">
                                <span className="font-medium">{accuracy}%</span>{" "}
                                <span className="text-muted-foreground">
                                  Accuracy
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* SCORE + ACTIONS */}
                          <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end gap-4 shrink-0">
                            <div className="lg:text-right">
                              <div className="text-xs text-muted-foreground mb-0.5">
                                Score
                              </div>

                              <div className="text-2xl font-bold tracking-tight tabular-nums">
                                {score}{" "}
                                <span className="text-sm font-medium text-muted-foreground">
                                  / {maxScore}
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap gap-2">
                              <Link href={`/results/${attempt.id}`}>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="gap-1.5"
                                >
                                  <ClipboardCheck className="h-4 w-4" />
                                  View solutions
                                </Button>
                              </Link>

                              {attempt.tests?.id && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="gap-1.5"
                                  onClick={() => startAttempt(attempt.test_id)}
                                  disabled={starting === attempt.test_id}
                                >
                                  {starting === attempt.test_id ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <RotateCcw className="h-4 w-4" />
                                  )}
                                  Retake
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
            <ViewAll count={submitted.length} pageSize={5} expanded={allRecent} onChange={setAllRecent} label="attempts"/>
          </section>
        )}
      </main>

      <SiteFooter />

      <Dialog open={!!renameTarget} onOpenChange={open => { if (!open && !renameBusy) setRenameTarget(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Rename custom test</DialogTitle><DialogDescription>Only the title changes. Questions and attempts stay the same.</DialogDescription></DialogHeader>
          <form onSubmit={saveRename} className="space-y-4">
            <Input aria-label="Custom test title" value={renameTitle} maxLength={120} onChange={e=>setRenameTitle(e.target.value)} disabled={renameBusy} autoFocus/>
            {renameError && <Alert variant="destructive"><AlertDescription>{renameError}</AlertDescription></Alert>}
            <DialogFooter><Button type="button" variant="outline" disabled={renameBusy} onClick={()=>setRenameTarget(null)}>Cancel</Button><Button type="submit" disabled={renameBusy || !renameTitle.trim()}>{renameBusy ? "Saving…" : "Save title"}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <DeleteConfirmation
        test={deleteTarget}
        deleting={deleteBusy}
        onCancel={() => {
          if (!deleteBusy) {
            setDeleteTarget(null);
          }
        }}
        onConfirm={deleteCustomTest}
      />
    </>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="p-16 flex items-center justify-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading dashboard…
        </div>
      }
    >
      <DashboardInner />
    </Suspense>
  );
}
