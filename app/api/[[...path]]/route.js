import { NextResponse } from "next/server";
import crypto from "crypto";
import Razorpay from "razorpay";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getTestEntitlement } from "@/lib/auth/entitlements";
import { fetchAllRows, writeBatches, chooseRandomIds } from "@/lib/tests/pagination.mjs";
import { customTestScope, customTestTitle } from "@/lib/tests/custom-test-title.mjs";
import { createIncorrectPractice, PracticeError } from "@/lib/tests/incorrect-practice.mjs";
import { parseCustomFilters, loadPaperCatalogue, resolveExamIds, countMatchingQuestions, loadMatchingQuestions } from "@/lib/tests/custom-test-pool.mjs";

// Extract Supabase user from Bearer token
async function getUserFromRequest(request) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
  if (!token) return null;

  const admin = getSupabaseAdmin();
  const { data, error } = await admin.auth.getUser(token);

  if (error || !data?.user) return null;
  return data.user;
}

function getRazorpay() {
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;

  if (!key_id || !key_secret) {
    throw new Error("Razorpay keys not configured on server");
  }

  return new Razorpay({
    key_id,
    key_secret,
  });
}

function getOneTimeAccessDates(plan, paymentCreatedAt) {
  const numericPaymentCreatedAt = Number(paymentCreatedAt);

  const startedAt =
    Number.isFinite(numericPaymentCreatedAt) &&
    numericPaymentCreatedAt > 0
      ? new Date(numericPaymentCreatedAt * 1000)
      : new Date();

  if (Number.isNaN(startedAt.getTime())) {
    throw new Error("Invalid payment creation timestamp.");
  }

  const durationDays = Number(plan?.duration_days);

  if (!Number.isInteger(durationDays) || durationDays <= 0) {
    throw new Error("Invalid one-time plan duration.");
  }

  const expiresAt = new Date(
    startedAt.getTime() +
      durationDays * 24 * 60 * 60 * 1000,
  );

  return {
    started_at:
      startedAt.toISOString(),

    expires_at:
      expiresAt.toISOString(),
  };
}

async function activateOneTimeSubscription({
  admin,
  subscriptionId,
  razorpayOrderId,
  razorpayPaymentId,
  paymentCreatedAt,
}) {
  const {
    data: subscription,
    error: subscriptionError,
  } = await admin
    .from("subscriptions")
    .select(
      "*, plans(id, name, price_paise, duration_days, features, billing_type)",
    )
    .eq("id", subscriptionId)
    .maybeSingle();

  if (subscriptionError) {
    return {
      ok: false,
      status: 500,
      error:
        `Unable to load one-time subscription: ${subscriptionError.message}`,
    };
  }

  if (!subscription) {
    return {
      ok: false,
      status: 404,
      error:
        "One-time subscription record was not found.",
    };
  }

  if (
    subscription.plans?.billing_type !==
    "one_time"
  ) {
    return {
      ok: false,
      status: 400,
      error:
        "This subscription is not a one-time plan.",
    };
  }

  if (
    subscription.razorpay_order_id !==
    razorpayOrderId
  ) {
    return {
      ok: false,
      status: 400,
      error:
        "Razorpay Order does not match the stored purchase.",
    };
  }

  /*
   * Idempotency:
   *
   * If this same payment already activated this row,
   * return success without creating another entitlement.
   */
  if (
    subscription.status ===
    "active"
  ) {
    if (
      subscription.razorpay_payment_id ===
      razorpayPaymentId
    ) {
      return {
        ok: true,
        alreadyActive: true,
        subscription,
      };
    }

    return {
      ok: false,
      status: 409,
      error:
        "This one-time payment has already been processed.",
    };
  }

  if (
    subscription.status !==
    "created"
  ) {
    return {
      ok: false,
      status: 409,
      error:
        `This one-time payment cannot be activated from status "${subscription.status}".`,
    };
  }

  let dates;

  try {
    dates =
      getOneTimeAccessDates(
        subscription.plans,
        paymentCreatedAt,
      );
  } catch (error) {
    return {
      ok: false,
      status: 500,
      error:
        error.message,
    };
  }

  const {
    data: updatedSubscription,
    error: updateError,
  } = await admin
    .from("subscriptions")
    .update({
      status: "active",

      started_at:
        dates.started_at,

      expires_at:
        dates.expires_at,

      cancel_at_period_end:
        false,

      razorpay_payment_id:
        razorpayPaymentId,

      updated_at:
        new Date().toISOString(),
    })
    .eq(
      "id",
      subscription.id,
    )
    .eq(
      "user_id",
      subscription.user_id,
    )
    .eq(
      "status",
      "created",
    )
    .eq(
      "razorpay_order_id",
      razorpayOrderId,
    )
    .select(
      "*, plans(id, name, price_paise, duration_days, features, billing_type)",
    )
    .maybeSingle();

  if (updateError) {
    return {
      ok: false,
      status: 500,
      error:
        `Unable to activate subscription: ${updateError.message}`,
    };
  }

  /*
   * Another verification/webhook request may have won
   * the race. Re-read the row.
   */
  if (!updatedSubscription) {
    const {
      data: current,
      error: currentError,
    } = await admin
      .from("subscriptions")
      .select(
        "*, plans(id, name, price_paise, duration_days, features, billing_type)",
      )
      .eq(
        "id",
        subscription.id,
      )
      .maybeSingle();

    if (currentError) {
      return {
        ok: false,
        status: 500,
        error:
          `Unable to confirm subscription activation: ${currentError.message}`,
      };
    }

    if (
      current?.status ===
        "active" &&
      current?.razorpay_payment_id ===
        razorpayPaymentId
    ) {
      return {
        ok: true,
        alreadyActive: true,
        subscription:
          current,
      };
    }

    return {
      ok: false,
      status: 409,
      error:
        "The one-time payment was already processed.",
    };
  }

  return {
    ok: true,
    alreadyActive: false,
    subscription:
      updatedSubscription,
  };
}

// ----------------------------------------------------------------------------
// POST /api/attempt/create
// ----------------------------------------------------------------------------

async function handleCreateAttempt(request) {
  const user = await getUserFromRequest(request);

  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const admin = getSupabaseAdmin();

  let body;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const { test_id } = body || {};

  if (!test_id) {
    return NextResponse.json({ error: "Missing test_id" }, { status: 400 });
  }

  // --------------------------------------------------------------------------
  // 1. Look up the actual test from the `tests` table.
  // --------------------------------------------------------------------------

  const { data: test, error: testError } = await admin
    .from("tests")
    .select("*")
    .eq("id", test_id)
    .maybeSingle();

  if (testError) {
    return NextResponse.json(
      { error: `Test lookup failed: ${testError.message}` },
      { status: 500 },
    );
  }

  if (!test) {
    return NextResponse.json({ error: "Test not found." }, { status: 404 });
  }

  if (test.is_user_generated && test.created_by !== user.id) {
    return NextResponse.json(
      { error: "You do not have access to this custom test." },
      { status: 403 },
    );
  }

  // --------------------------------------------------------------------------
  // 2. Check whether the user is allowed to access this particular test.
  // --------------------------------------------------------------------------

  const entitlement = await getTestEntitlement(
    user.id,
    test_id,
  );

  if (!entitlement?.allowed) {
    return NextResponse.json(
      {
        error:
          entitlement?.reason ||
          "You do not have access to this test.",
      },
      { status: 403 },
    );
  }

  // --------------------------------------------------------------------------
  // 3. Check whether the user already has an in-progress attempt.
  // --------------------------------------------------------------------------

  const {
    data: existingAttempt,
    error: attemptLookupError,
  } = await admin
    .from("test_attempts")
    .select("*")
    .eq("user_id", user.id)
    .eq("test_id", test_id)
    .eq("status", "in_progress")
    .maybeSingle();

  if (attemptLookupError) {
    return NextResponse.json(
      {
        error:
          `Attempt lookup failed: ${attemptLookupError.message}`,
      },
      { status: 500 },
    );
  }

  if (existingAttempt) {
    const {
      data: testQuestions,
      error: testQuestionsError,
    } = await fetchAllRows(() => admin
      .from("test_questions")
      .select("question_id")
      .eq("test_id", test_id).order("question_id"));

    if (testQuestionsError) {
      return NextResponse.json(
        {
          error:
            `Unable to load test questions: ${testQuestionsError.message}`,
        },
        { status: 500 },
      );
    }

    if (!testQuestions?.length || testQuestions.length !== test.total_questions) {
      return NextResponse.json({ error: "The test question list is incomplete." }, { status: 409 });
    }
    if (testQuestions?.length) {
      const responseRows =
        testQuestions.map(
          (row) => ({
            attempt_id:
              existingAttempt.id,

            question_id:
              row.question_id,
          }),
        );

      const {
        error: responseInsertError,
      } = await writeBatches(responseRows, (batch) => admin
        .from("attempt_responses")
        .upsert(
          batch,
          {
            onConflict:
              "attempt_id,question_id",

            ignoreDuplicates:
              true,
          },
        ));

      if (responseInsertError) {
        return NextResponse.json(
          {
            error:
              `Unable to initialize responses: ${responseInsertError.message}`,
          },
          { status: 500 },
        );
      }
    }

    return NextResponse.json({
      ok: true,
      attempt_id:
        existingAttempt.id,
      attempt:
        existingAttempt,
      resumed:
        true,
    });
  }

  // --------------------------------------------------------------------------
  // 4. Create a new attempt.
  // --------------------------------------------------------------------------

  const {
    data: attempt,
    error: attemptInsertError,
  } = await admin
    .from("test_attempts")
    .insert({
      user_id:
        user.id,

      test_id,

      status:
        "in_progress",

      started_at:
        new Date().toISOString(),
    })
    .select()
    .single();

  if (attemptInsertError) {
    return NextResponse.json(
      {
        error:
          `Unable to create attempt: ${attemptInsertError.message}`,
      },
      { status: 500 },
    );
  }

  // --------------------------------------------------------------------------
  // 5. Pre-create one attempt_responses row for every question.
  // --------------------------------------------------------------------------

  const {
    data: testQuestions,
    error: testQuestionsError,
  } = await fetchAllRows(() => admin
    .from("test_questions")
    .select("question_id")
    .eq("test_id", test_id).order("question_id"));

  if (testQuestionsError) {
    await admin
      .from("test_attempts")
      .delete()
      .eq("id", attempt.id)
      .eq("user_id", user.id);

    return NextResponse.json(
      {
        error:
          `Unable to load test questions: ${testQuestionsError.message}`,
      },
      { status: 500 },
    );
  }

  if (!testQuestions?.length || testQuestions.length !== test.total_questions) {
    await admin
      .from("test_attempts")
      .delete()
      .eq("id", attempt.id)
      .eq("user_id", user.id);

    return NextResponse.json(
      {
        error:
          "The test question list is empty or incomplete.",
      },
      { status: 400 },
    );
  }

  const responseRows =
    testQuestions.map(
      (row) => ({
        attempt_id:
          attempt.id,

        question_id:
          row.question_id,
      }),
    );

  const {
    error: responseInsertError,
  } = await writeBatches(responseRows, (batch) => admin
    .from("attempt_responses")
    .insert(batch));

  if (responseInsertError) {
    await admin
      .from("test_attempts")
      .delete()
      .eq("id", attempt.id)
      .eq("user_id", user.id);

    return NextResponse.json(
      {
        error:
          `Unable to initialize responses: ${responseInsertError.message}`,
      },
      { status: 500 },
    );
  }

  return NextResponse.json({
    ok: true,
    attempt_id:
      attempt.id,
    attempt,
    resumed:
      false,
  });
}

// ----------------------------------------------------------------------------
// POST /api/attempt/submit
// ----------------------------------------------------------------------------

async function handleSubmitAttempt(request) {
  const user = await getUserFromRequest(request);

  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const admin = getSupabaseAdmin();

  let body;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const { attempt_id, answers } = body || {};

  if (!attempt_id || !Array.isArray(answers)) {
    return NextResponse.json(
      { error: "attempt_id and answers are required." },
      { status: 400 },
    );
  }

  const { data: attempt, error: attemptError } = await admin
    .from("attempts")
    .select("*")
    .eq("id", attempt_id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (attemptError) {
    return NextResponse.json(
      { error: `Attempt lookup failed: ${attemptError.message}` },
      { status: 500 },
    );
  }

  if (!attempt) {
    return NextResponse.json({ error: "Attempt not found." }, { status: 404 });
  }

  if (attempt.status !== "in_progress") {
    return NextResponse.json(
      { error: "This attempt has already been submitted." },
      { status: 409 },
    );
  }

  const { data: questions, error: questionsError } = await admin
    .from("questions")
    .select(
      `
      id,
      correct_option_label,
      answer_status,
      question_options (
        option_id,
        option_text
      )
    `,
    )
    .eq("exam_id", attempt.test_id)
    .order("sequence_number");

  if (questionsError) {
    return NextResponse.json(
      {
        error: `Unable to load questions: ${questionsError.message}`,
      },
      { status: 500 },
    );
  }

  const answerMap = new Map();

  for (const answer of answers) {
    if (!answer?.question_id) continue;

    answerMap.set(String(answer.question_id), {
      selected_option: answer.selected_option
        ? String(answer.selected_option)
        : null,
    });
  }

  let score = 0;
  let attempted = 0;

  const answerRows = [];

  for (const question of questions || []) {
    const answer = answerMap.get(String(question.id));
    const selectedOption = answer?.selected_option || null;

    if (selectedOption) {
      attempted += 1;
    }

    let isCorrect = null;

    if (question.answer_status === "valid") {
      isCorrect =
        selectedOption &&
        String(selectedOption) === String(question.correct_option_label);

      if (isCorrect) {
        score += 1;
      }
    }

    answerRows.push({
      attempt_id: attempt.id,
      question_id: question.id,
      selected_option: selectedOption,
      is_correct: isCorrect,
    });
  }

  await admin
    .from("attempt_answers")
    .delete()
    .eq("attempt_id", attempt.id);

  if (answerRows.length) {
    const { error: answerInsertError } = await admin
      .from("attempt_answers")
      .insert(answerRows);

    if (answerInsertError) {
      return NextResponse.json(
        {
          error: `Unable to save answers: ${answerInsertError.message}`,
        },
        { status: 500 },
      );
    }
  }

  const completedAt =
    new Date().toISOString();

  const {
    data: updatedAttempt,
    error: updateAttemptError,
  } = await admin
    .from("attempts")
    .update({
      status:
        "completed",

      score,

      attempted,

      total_questions:
        questions?.length || 0,

      completed_at:
        completedAt,
    })
    .eq("id", attempt.id)
    .eq("user_id", user.id)
    .select()
    .single();

  if (updateAttemptError) {
    return NextResponse.json(
      {
        error:
          `Unable to complete attempt: ${updateAttemptError.message}`,
      },
      { status: 500 },
    );
  }

  return NextResponse.json({
    ok: true,
    attempt:
      updatedAttempt,
    score,
    attempted,
    total_questions:
      questions?.length || 0,
  });
}

// ----------------------------------------------------------------------------
// POST /api/custom-test/create
// ----------------------------------------------------------------------------

async function handleCustomTestPapers(request) {
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  try {
    const entitlement = await getTestEntitlement(user.id, "custom");
    if (!entitlement?.allowed) return NextResponse.json({ error: entitlement?.reason || "An active Test Series subscription is required." }, { status: 403 });
    const catalogue = await loadPaperCatalogue(getSupabaseAdmin());
    return NextResponse.json({ sessions: catalogue.map(({ examIds, ...session }) => session) },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Unable to load paper catalogue", error);
    return NextResponse.json({ error: "Unable to load paper ranges. Please try again." }, { status: 500 });
  }
}

async function handleCustomTestCount(request) {
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  let filters;
  try { filters = parseCustomFilters(await request.json()); }
  catch (error) { return NextResponse.json({ error: error.message || "Invalid filters." }, { status: 400 }); }
  try {
    const entitlement = await getTestEntitlement(user.id, "custom");
    if (!entitlement?.allowed) return NextResponse.json({ error: entitlement?.reason || "An active Test Series subscription is required." }, { status: 403 });
    const admin = getSupabaseAdmin();
    let examIds;
    try { examIds = await resolveExamIds(admin, filters.paper_range); }
    catch (error) {
      if (typeof error?.message === "string" && error.message.startsWith("The selected paper range")) return NextResponse.json({ error: error.message }, { status: 400 });
      throw error;
    }
    const count = await countMatchingQuestions(admin, filters, examIds);
    return NextResponse.json({ count }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Unable to count custom questions", error);
    return NextResponse.json({ error: "Unable to count matching questions. Please try again." }, { status: 500 });
  }
}

async function handleCustomTestCreate(request) {
  const user = await getUserFromRequest(request);

  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const admin = getSupabaseAdmin();

  let body;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  let filters;
  try { filters = parseCustomFilters(body || {}); }
  catch (error) { return NextResponse.json({ error: error.message }, { status: 400 }); }
  const { unit_ids, paper_range } = filters;
  const { count = 20 } = body || {};

  const requestedCount = Number(count);

  if (!Number.isSafeInteger(requestedCount) || requestedCount < 1) {
    return NextResponse.json(
      { error: "count must be a positive integer." },
      { status: 400 },
    );
  }

  const requestedQuestionCount = requestedCount;

  // --------------------------------------------------------------------------
  // Custom tests require Test Series entitlement.
  // --------------------------------------------------------------------------

  const entitlement =
    await getTestEntitlement(
      user.id,
      "custom",
    );

  if (!entitlement?.allowed) {
    return NextResponse.json(
      {
        error:
          entitlement?.reason ||
          "An active Test Series subscription is required for custom tests.",
      },
      { status: 403 },
    );
  }

  // Resolve the selection before creating any records. Do not infer units
  // from the sampled questions: a random sample may omit a selected unit.
  const selectedUnitIds = [...new Set(unit_ids)];
  let scope;
  const { data: unitCatalogue, error: unitError } = selectedUnitIds.length
    ? await fetchAllRows(() => admin.from("units").select("id, name, sort_order").order("sort_order").order("id"))
    : { data: [], error: null };
  if (unitError) {
    return NextResponse.json({ error: "Unable to load selected units." }, { status: 500 });
  }
  try {
    scope = customTestScope(selectedUnitIds, unitCatalogue || []);
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  // --------------------------------------------------------------------------
  // Build the matching question pool.
  // --------------------------------------------------------------------------

  let examIds;
  try { examIds = await resolveExamIds(admin, paper_range); }
  catch (error) {
    if (typeof error?.message === "string" && error.message.startsWith("The selected paper range")) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("Unable to resolve paper range", error);
    return NextResponse.json({ error: "Unable to load paper ranges. Please try again." }, { status: 500 });
  }
  const { data: pool, error: poolError } = await loadMatchingQuestions(admin, filters, examIds);

  if (poolError) {
    return NextResponse.json(
      {
        error:
          `Unable to load matching questions: ${poolError.message}`,
      },
      { status: 500 },
    );
  }

  if (!pool || pool.length === 0) {
    return NextResponse.json(
      {
        error:
          "No questions match the selected criteria.",
      },
      { status: 400 },
    );
  }

  // --------------------------------------------------------------------------
  // Randomize the question pool using Fisher-Yates.
  // --------------------------------------------------------------------------

  const chosen = chooseRandomIds(pool, requestedQuestionCount);

  // --------------------------------------------------------------------------
  // Create the actual test.
  // --------------------------------------------------------------------------

  const testKey =
    `CUSTOM_${user.id.slice(0, 8)}_${Date.now()}`;

  const {
    data: test,
    error: testError,
  } = await admin
    .from("tests")
    .insert({
      test_id:
        testKey,

      title:
        customTestTitle(scope, chosen.length),

      paper_range,

      test_type:
        "custom",

      total_questions:
        chosen.length,

      duration_minutes:
        Math.max(
          10,
          chosen.length,
        ),

      marks_per_question:
        2,

      negative_marking:
        false,

      is_premium:
        true,

      is_user_generated:
        true,

      created_by:
        user.id,

      status:
        "published",
    })
    .select()
    .single();

  if (testError) {
    return NextResponse.json(
      {
        error:
          `Unable to create custom test: ${testError.message}`,
      },
      { status: 500 },
    );
  }

  // --------------------------------------------------------------------------
  // Attach the selected questions to the newly-created test.
  // --------------------------------------------------------------------------

  const testQuestionRows =
    chosen.map(
      (questionId, index) => ({
        test_id:
          test.id,

        question_id:
          questionId,

        sequence_number:
          index + 1,
      }),
    );

  const {
    error: testQuestionsError,
  } = await writeBatches(testQuestionRows, (batch) => admin
    .from("test_questions")
    .insert(batch));

  if (testQuestionsError) {
    await admin
      .from("tests")
      .delete()
      .eq("id", test.id);

    return NextResponse.json(
      {
        error:
          `Unable to attach questions to custom test: ${testQuestionsError.message}`,
      },
      { status: 500 },
    );
  }

  return NextResponse.json({
    ok: true,
    test_uuid:
      test.id,
    total:
      chosen.length,
  });
}

// ----------------------------------------------------------------------------
// POST /api/results/incorrect-practice
async function handleIncorrectPractice(request) {
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  let body;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "Invalid request body." }, { status: 400 }); }
  try {
    const result = await createIncorrectPractice({
      db: getSupabaseAdmin(), userId: user.id, attemptId: body?.attempt_id,
      expectedCount: body?.expected_count, entitlement: getTestEntitlement,
      testKey: "REVIEW_" + crypto.randomUUID(),
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof PracticeError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Unable to create incorrect-question practice", error);
    return NextResponse.json({ error: "Unable to create practice test. Please try again." }, { status: 500 });
  }
}

// ----------------------------------------------------------------------------
// POST /api/billing/create-subscription
// ----------------------------------------------------------------------------

async function handleCreateSubscription(request) {
  const user = await getUserFromRequest(request);

  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const admin = getSupabaseAdmin();

  let body;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const { plan_id } = body || {};

  if (!plan_id) {
    return NextResponse.json(
      { error: "Missing plan_id." },
      { status: 400 },
    );
  }

  const {
    data: plan,
    error: planError,
  } = await admin
    .from("plans")
    .select("*")
    .eq("id", plan_id)
    .eq("is_active", true)
    .maybeSingle();

  if (planError) {
    return NextResponse.json(
      {
        error:
          `Plan lookup failed: ${planError.message}`,
      },
      { status: 500 },
    );
  }

  if (!plan) {
    return NextResponse.json(
      {
        error:
          "Selected plan is not available.",
      },
      { status: 404 },
    );
  }

   if (!plan.is_purchasable) {
    return NextResponse.json(
      {
        error:
          "This plan is not currently available for purchase.",
      },
      { status: 400 },
    );
  }

  if (plan.billing_type !== "recurring") {
    return NextResponse.json(
      {
        error:
          "This plan uses one-time payment checkout and cannot be purchased through the subscription flow.",
      },
      { status: 400 },
    );
  }

  if (!plan.razorpay_plan_id) {
    return NextResponse.json(
      {
        error:
          "This recurring plan is missing its Razorpay Plan ID.",
      },
      { status: 500 },
    );
  }

  const {
    data: existingSubscriptions,
    error: existingError,
  } = await admin
    .from("subscriptions")
    .select("*, plans(name, billing_type)")
    .eq("user_id", user.id)
    .order(
      "created_at",
      { ascending: false },
    );

  if (existingError) {
    return NextResponse.json(
      {
        error:
          `Unable to check existing subscriptions: ${existingError.message}`,
      },
      { status: 500 },
    );
  }

  const activeSubscription =
    (existingSubscriptions || []).find(
      (sub) =>
        sub.status === "active" &&
        (!sub.expires_at ||
          new Date(sub.expires_at) >
            new Date()),
    ) || null;

  if (activeSubscription) {
    return NextResponse.json(
      {
        error:
          "You already have an active subscription.",

        subscription_id:
          activeSubscription.razorpay_subscription_id,
      },
      { status: 409 },
    );
  }

  const pastDueSubscription =
    (existingSubscriptions || []).find(
      (sub) =>
        sub.status === "past_due",
    ) || null;

  if (pastDueSubscription) {
    return NextResponse.json(
      {
        error:
          "You already have a subscription with an unresolved payment status.",

        subscription_id:
          pastDueSubscription.razorpay_subscription_id,
      },
      { status: 409 },
    );
  }

  const createdOneTimeSubscription =
    (existingSubscriptions || []).find(
      (sub) =>
        sub.status === "created" &&
        sub.plans?.billing_type === "one_time",
    ) || null;

  if (createdOneTimeSubscription) {
    return NextResponse.json(
      {
        error:
          "You already have a one-time payment in progress. Please finish or close the current payment before starting another subscription.",

        order_id:
          createdOneTimeSubscription.razorpay_order_id || null,
      },
      { status: 409 },
    );
  }

  const createdSubscription =
    (existingSubscriptions || []).find(
      (sub) =>
        sub.status === "created" &&
        sub.plans?.billing_type === "recurring",
    ) || null;

  if (createdSubscription) {
    let providerSubscription;

    try {
      const rzp =
        getRazorpay();

      providerSubscription =
        await rzp.subscriptions.fetch(
          createdSubscription.razorpay_subscription_id,
        );
    } catch (e) {
      return NextResponse.json(
        {
          error:
            `Unable to check existing Razorpay subscription: ` +
            `${e?.error?.description || e?.message || "Unknown Razorpay error."}`,
        },
        { status: 500 },
      );
    }

    if (
      providerSubscription.status ===
        "cancelled" ||
      providerSubscription.status ===
        "expired"
    ) {
      await admin
        .from("subscriptions")
        .update({
          status:
            providerSubscription.status ===
              "cancelled"
              ? "cancelled"
              : "expired",

          updated_at:
            new Date().toISOString(),
        })
        .eq(
          "id",
          createdSubscription.id,
        )
        .eq(
          "user_id",
          user.id,
        );
    } else if (
      providerSubscription.status ===
      "active"
    ) {
      return NextResponse.json(
        {
          error:
            "You already have an active subscription.",

          subscription_id:
            providerSubscription.id,
        },
        { status: 409 },
      );
    } else if (
      providerSubscription.customer_id
    ) {
      return NextResponse.json(
        {
          error:
            "Your payment authorization is already in progress. Please finish the current payment before starting another subscription.",

          subscription_id:
            createdSubscription.razorpay_subscription_id,
        },
        { status: 409 },
      );
    } else {
      return NextResponse.json(
        {
          error:
            "You already have a subscription that is still being processed. Please finish or close the current payment window before starting another subscription.",

          subscription_id:
            createdSubscription.razorpay_subscription_id,
        },
        { status: 409 },
      );
    }
  }

  const rzp =
    getRazorpay();

  const expireBy =
    Math.floor(
      Date.now() / 1000,
    ) +
    30 * 60;

  let razorpaySubscription;

  try {
    razorpaySubscription =
      await rzp.subscriptions.create({
        plan_id:
          plan.razorpay_plan_id,

        total_count:
          12,

        customer_notify:
          1,

        expire_by:
          expireBy,
      });
  } catch (e) {
    return NextResponse.json(
      {
        error:
          `Unable to create Razorpay subscription: ` +
          `${e?.error?.description || e?.message || "Unknown Razorpay error."}`,
      },
      { status: 500 },
    );
  }

  const authorizationExpiry =
    new Date(
      (razorpaySubscription.expire_by ||
        expireBy) *
        1000,
    );

  const {
    data: insertedSubscription,
    error: insertError,
  } = await admin
    .from("subscriptions")
    .insert({
      user_id:
        user.id,

      plan_id:
        plan.id,

      razorpay_subscription_id:
        razorpaySubscription.id,

      razorpay_customer_id:
        razorpaySubscription.customer_id ||
        null,

      status:
        razorpaySubscription.status ||
        "created",

      cancel_at_period_end:
        false,

      expires_at:
        authorizationExpiry.toISOString(),

      created_at:
        new Date().toISOString(),

      updated_at:
        new Date().toISOString(),
    })
    .select()
    .single();

  if (insertError) {
    try {
      await rzp.subscriptions.cancel(
        razorpaySubscription.id,
        {
          cancel_at_cycle_end:
            false,
        },
      );
    } catch (cancelError) {
      console.error(
        "Failed to clean up orphaned Razorpay subscription:",
        cancelError,
      );
    }

    return NextResponse.json(
      {
        error:
          `Unable to save subscription: ${insertError.message}`,
      },
      { status: 500 },
    );
  }

  return NextResponse.json({
    ok: true,

    subscription_id:
      insertedSubscription.razorpay_subscription_id,

    razorpay_key_id:
      process.env.RAZORPAY_KEY_ID,
  });
}

// ----------------------------------------------------------------------------
// POST /api/billing/create-order
// ----------------------------------------------------------------------------

async function handleCreateOrder(request) {
  const user =
    await getUserFromRequest(
      request,
    );

  if (!user) {
    return NextResponse.json(
      {
        error:
          "Not authenticated",
      },
      { status: 401 },
    );
  }

  const admin =
    getSupabaseAdmin();

  let body;

  try {
    body =
      await request.json();
  } catch {
    return NextResponse.json(
      {
        error:
          "Invalid request body",
      },
      { status: 400 },
    );
  }

  const { plan_id } =
    body || {};

  if (!plan_id) {
    return NextResponse.json(
      {
        error:
          "Missing plan_id.",
      },
      { status: 400 },
    );
  }

  const {
    data: plan,
    error: planError,
  } = await admin
    .from("plans")
    .select("*")
    .eq(
      "id",
      plan_id,
    )
    .eq(
      "is_active",
      true,
    )
    .maybeSingle();

  if (planError) {
    return NextResponse.json(
      {
        error:
          `Plan lookup failed: ${planError.message}`,
      },
      { status: 500 },
    );
  }

  if (!plan) {
    return NextResponse.json(
      {
        error:
          "Selected plan is not available.",
      },
      { status: 404 },
    );
  }

  if (!plan.is_purchasable) {
    return NextResponse.json(
      {
        error:
          "This plan is not currently available for purchase.",
      },
      { status: 400 },
    );
  }

  if (
    plan.billing_type !==
    "one_time"
  ) {
    return NextResponse.json(
      {
        error:
          "Selected plan must use one-time payment checkout.",
      },
      { status: 400 },
    );
  }

  const amount =
    Number(
      plan.price_paise,
    );

  const durationDays =
    Number(
      plan.duration_days,
    );

  if (
    !Number.isInteger(
      amount,
    ) ||
    amount <= 0 ||
    !Number.isInteger(
      durationDays,
    ) ||
    durationDays <= 0
  ) {
    return NextResponse.json(
      {
        error:
          "The selected plan has invalid billing configuration.",
      },
      { status: 500 },
    );
  }

  const {
    data:
      existingSubscriptions,
    error:
      existingError,
  } = await admin
    .from("subscriptions")
    .select(
      "*, plans(id, name, price_paise, duration_days, features, billing_type)",
    )
    .eq(
      "user_id",
      user.id,
    )
    .order(
      "created_at",
      {
        ascending:
          false,
      },
    );

  if (existingError) {
    return NextResponse.json(
      {
        error:
          `Unable to check existing subscriptions: ${existingError.message}`,
      },
      { status: 500 },
    );
  }

  const now =
    new Date();

  const activeSubscription =
    (existingSubscriptions || [])
      .find(
        (sub) =>
          sub.status ===
            "active" &&
          (
            !sub.expires_at ||
            new Date(
              sub.expires_at,
            ) > now
          ),
      ) || null;

  if (
    activeSubscription
  ) {
    return NextResponse.json(
      {
        error:
          "You already have an active subscription. You can purchase another plan after your current access expires.",

        subscription_id:
          activeSubscription
            .razorpay_subscription_id ||
          null,
      },
      { status: 409 },
    );
  }

  const pastDueSubscription =
    (existingSubscriptions || [])
      .find(
        (sub) =>
          sub.status ===
          "past_due",
      ) || null;

  if (
    pastDueSubscription
  ) {
    return NextResponse.json(
      {
        error:
          "You already have a subscription with an unresolved payment status.",
      },
      { status: 409 },
    );
  }

  const createdSubscription =
    (existingSubscriptions || [])
      .find(
        (sub) =>
          sub.status ===
          "created",
      ) || null;

  /*
   * The user may not have another payment flow
   * already in progress.
   */
  if (
    createdSubscription
  ) {
    if (
      createdSubscription
        .plans?.billing_type !==
      "one_time"
    ) {
      return NextResponse.json(
        {
          error:
            "You already have a monthly payment in progress. Please finish or close the current payment before starting another purchase.",

          subscription_id:
            createdSubscription
              .razorpay_subscription_id ||
            null,
        },
        { status: 409 },
      );
    }

    if (
      createdSubscription.plan_id !==
      plan.id
    ) {
      return NextResponse.json(
        {
          error:
            "Another one-time payment is already in progress.",

          order_id:
            createdSubscription
              .razorpay_order_id ||
            null,
        },
        { status: 409 },
      );
    }

    if (
      !createdSubscription
        .razorpay_order_id
    ) {
      return NextResponse.json(
        {
          error:
            "Your previous payment attempt is still being initialized. Please try again in a moment.",
        },
        { status: 409 },
      );
    }

    const rzp =
      getRazorpay();

    let existingOrder;

    try {
      existingOrder =
        await rzp.orders.fetch(
          createdSubscription
            .razorpay_order_id,
        );
    } catch (e) {
      return NextResponse.json(
        {
          error:
            `Unable to check the existing Razorpay Order: ` +
            `${e?.error?.description || e?.message || "Unknown Razorpay error."}`,
        },
        { status: 500 },
      );
    }

    if (
      existingOrder.id !==
        createdSubscription
          .razorpay_order_id ||
      Number(
        existingOrder.amount,
      ) !== amount ||
      existingOrder.currency !==
        "INR"
    ) {
      return NextResponse.json(
        {
          error:
            "The stored Razorpay Order does not match the selected plan.",
        },
        { status: 500 },
      );
    }

    /*
     * If the Order was paid but the browser never reached
     * verify-order, reconcile it here.
     */
    if (
      existingOrder.status ===
      "paid"
    ) {
      let payments;

      try {
        payments =
          await rzp.orders.fetchPayments(
            existingOrder.id,
          );
      } catch (e) {
        return NextResponse.json(
          {
            error:
              `The Razorpay Order is already paid, but its payment could not be reconciled yet: ` +
              `${e?.error?.description || e?.message || "Unknown Razorpay error."}`,
          },
          { status: 500 },
        );
      }

      const capturedPayment =
        (payments?.items || [])
          .find(
            (payment) =>
              payment?.status ===
                "captured" &&
              Number(
                payment?.amount,
              ) === amount &&
              payment?.currency ===
                "INR" &&
              payment?.order_id ===
                existingOrder.id,
          ) || null;

      if (
        !capturedPayment
      ) {
        return NextResponse.json(
          {
            error:
              "The Razorpay Order is marked paid, but no matching captured payment was found yet.",
          },
          { status: 409 },
        );
      }

      const activation =
        await activateOneTimeSubscription({
          admin,

          subscriptionId:
            createdSubscription.id,

          razorpayOrderId:
            existingOrder.id,

          razorpayPaymentId:
            capturedPayment.id,

          paymentCreatedAt:
            capturedPayment.created_at,
        });

      if (
        !activation.ok
      ) {
        return NextResponse.json(
          {
            error:
              activation.error,
          },
          {
            status:
              activation.status ||
              500,
          },
        );
      }

      return NextResponse.json({
        ok: true,

        already_paid:
          true,

        subscription_id:
          activation
            .subscription.id,

        expires_at:
          activation
            .subscription
            .expires_at,

        razorpay_key_id:
          process.env
            .RAZORPAY_KEY_ID,
      });
    }

    return NextResponse.json({
      ok: true,

      order_id:
        existingOrder.id,

      amount,

      currency:
        "INR",

      razorpay_key_id:
        process.env
          .RAZORPAY_KEY_ID,

      resumed:
        true,
    });
  }

  /*
   * Create our local pending entitlement first.
   *
   * It has status=created and therefore grants no access.
   */
  const nowIso =
    new Date().toISOString();

  const {
    data:
      pendingSubscription,
    error:
      pendingInsertError,
  } = await admin
    .from("subscriptions")
    .insert({
      user_id:
        user.id,

      plan_id:
        plan.id,

      status:
        "created",

      started_at:
        nowIso,

      expires_at:
        nowIso,

      cancel_at_period_end:
        false,

      created_at:
        nowIso,

      updated_at:
        nowIso,
    })
    .select(
      "id, user_id, plan_id, status",
    )
    .single();

  /*
   * The partial unique index protects against concurrent
   * create-order requests.
   */
  if (
    pendingInsertError
  ) {
    if (
      pendingInsertError.code ===
      "23505"
    ) {
      const {
        data:
          existingCreated,
        error:
          createdLookupError,
      } = await admin
        .from("subscriptions")
        .select(
          "*, plans(id, name, price_paise, duration_days, features, billing_type)",
        )
        .eq(
          "user_id",
          user.id,
        )
        .eq(
          "status",
          "created",
        )
        .maybeSingle();

      if (
        !createdLookupError &&
        existingCreated
      ) {
        if (
          existingCreated
            .plans?.billing_type ===
          "one_time"
        ) {
          return NextResponse.json(
            {
              error:
                "A one-time payment is already in progress. Please continue that payment.",

              order_id:
                existingCreated
                  .razorpay_order_id ||
                null,
            },
            { status: 409 },
          );
        }

        return NextResponse.json(
          {
            error:
              "A monthly payment is already in progress. Please finish or close the current payment before starting another purchase.",

            subscription_id:
              existingCreated
                .razorpay_subscription_id ||
              null,
          },
          { status: 409 },
        );
      }
    }

    return NextResponse.json(
      {
        error:
          `Unable to create pending payment record: ${pendingInsertError.message}`,
      },
      { status: 500 },
    );
  }

  const rzp =
    getRazorpay();

  let razorpayOrder;

  try {
    razorpayOrder =
      await rzp.orders.create({
        amount,

        currency:
          "INR",

        receipt:
          pendingSubscription.id,

        partial_payment:
          false,

        notes: {
          subscription_id:
            pendingSubscription.id,

          user_id:
            user.id,

          plan_id:
            plan.id,
        },
      });
  } catch (e) {
    await admin
      .from("subscriptions")
      .update({
        status:
          "cancelled",

        updated_at:
          new Date().toISOString(),
      })
      .eq(
        "id",
        pendingSubscription.id,
      )
      .eq(
        "status",
        "created",
      );

    return NextResponse.json(
      {
        error:
          `Unable to create Razorpay Order: ` +
          `${e?.error?.description || e?.message || "Unknown Razorpay error."}`,
      },
      { status: 500 },
    );
  }

  const {
    error:
      orderUpdateError,
  } = await admin
    .from("subscriptions")
    .update({
      razorpay_order_id:
        razorpayOrder.id,

      updated_at:
        new Date().toISOString(),
    })
    .eq(
      "id",
      pendingSubscription.id,
    )
    .eq(
      "status",
      "created",
    );

  if (
    orderUpdateError
  ) {
    console.error(
      "One-time payment order was created at Razorpay but could not be saved locally:",
      orderUpdateError,
    );

    /*
     * The customer has not received the Order ID yet,
     * so they cannot legitimately pay against it.
     *
     * Mark the local pending row cancelled.
     */
    await admin
      .from("subscriptions")
      .update({
        status:
          "cancelled",

        updated_at:
          new Date().toISOString(),
      })
      .eq(
        "id",
        pendingSubscription.id,
      )
      .eq(
        "status",
        "created",
      );

    return NextResponse.json(
      {
        error:
          "Payment initialization could not be completed safely. Please try again.",
      },
      { status: 500 },
    );
  }

  return NextResponse.json({
    ok: true,

    order_id:
      razorpayOrder.id,

    amount,

    currency:
      "INR",

    razorpay_key_id:
      process.env
        .RAZORPAY_KEY_ID,
  });
}

// ----------------------------------------------------------------------------
// POST /api/billing/verify-order
// ----------------------------------------------------------------------------

async function handleVerifyOrder(request) {
  const user =
    await getUserFromRequest(
      request,
    );

  if (!user) {
    return NextResponse.json(
      {
        error:
          "Not authenticated",
      },
      { status: 401 },
    );
  }

  const admin =
    getSupabaseAdmin();

  let body;

  try {
    body =
      await request.json();
  } catch {
    return NextResponse.json(
      {
        error:
          "Invalid request body",
      },
      { status: 400 },
    );
  }

  const {
    razorpay_payment_id,
    razorpay_order_id,
    razorpay_signature,
  } =
    body || {};

  if (
    !razorpay_payment_id ||
    !razorpay_order_id ||
    !razorpay_signature
  ) {
    return NextResponse.json(
      {
        error:
          "Incomplete Razorpay Order verification data.",
      },
      { status: 400 },
    );
  }

  const {
    data:
      subscription,
    error:
      subscriptionError,
  } = await admin
    .from("subscriptions")
    .select(
      "*, plans(id, name, price_paise, duration_days, features, billing_type)",
    )
    .eq(
      "razorpay_order_id",
      razorpay_order_id,
    )
    .maybeSingle();

  if (
    subscriptionError
  ) {
    return NextResponse.json(
      {
        error:
          `Order subscription lookup failed: ${subscriptionError.message}`,
      },
      { status: 500 },
    );
  }

  if (!subscription) {
    return NextResponse.json(
      {
        error:
          "This Razorpay Order is not associated with a valid Forensique purchase.",
      },
      { status: 404 },
    );
  }

  if (
    subscription.user_id !==
    user.id
  ) {
    return NextResponse.json(
      {
        error:
          "This payment does not belong to the current user.",
      },
      { status: 403 },
    );
  }

  if (
    subscription.plans
      ?.billing_type !==
    "one_time"
  ) {
    return NextResponse.json(
      {
        error:
          "This Order is not associated with a one-time plan.",
      },
      { status: 400 },
    );
  }

  const secret =
    process.env
      .RAZORPAY_KEY_SECRET;

  if (!secret) {
    return NextResponse.json(
      {
        error:
          "Razorpay secret is not configured.",
      },
      { status: 500 },
    );
  }

  /*
   * SECURITY:
   *
   * The HMAC is generated using the Order ID stored
   * in our database, not blindly using client data.
   */
  const generatedSignature =
    crypto
      .createHmac(
        "sha256",
        secret,
      )
      .update(
        `${subscription.razorpay_order_id}|${razorpay_payment_id}`,
      )
      .digest("hex");

  const generatedBuffer =
    Buffer.from(
      generatedSignature,
    );

  const suppliedBuffer =
    Buffer.from(
      razorpay_signature,
    );

  if (
    generatedBuffer.length !==
      suppliedBuffer.length ||
    !crypto.timingSafeEqual(
      generatedBuffer,
      suppliedBuffer,
    )
  ) {
    return NextResponse.json(
      {
        error:
          "Invalid Razorpay payment signature.",
      },
      { status: 400 },
    );
  }

  const rzp =
    getRazorpay();

  let order;
  let payment;

  try {
    order =
      await rzp.orders.fetch(
        subscription
          .razorpay_order_id,
      );

    payment =
      await rzp.payments.fetch(
        razorpay_payment_id,
      );
  } catch (e) {
    return NextResponse.json(
      {
        error:
          `Unable to verify Razorpay payment: ` +
          `${e?.error?.description || e?.message || "Unknown Razorpay error."}`,
      },
      { status: 500 },
    );
  }

  if (
    order.id !==
    subscription.razorpay_order_id
  ) {
    return NextResponse.json(
      {
        error:
          "Razorpay Order mismatch.",
      },
      { status: 400 },
    );
  }

  if (
    payment.id !==
    razorpay_payment_id
  ) {
    return NextResponse.json(
      {
        error:
          "Razorpay Payment mismatch.",
      },
      { status: 400 },
    );
  }

  if (
    payment.order_id !==
    order.id
  ) {
    return NextResponse.json(
      {
        error:
          "Payment is not linked to the expected Razorpay Order.",
      },
      { status: 400 },
    );
  }

  if (
    Number(order.amount) !==
      Number(
        subscription
          .plans
          .price_paise,
      ) ||
    order.currency !==
      "INR"
  ) {
    return NextResponse.json(
      {
        error:
          "Razorpay Order amount does not match the selected plan.",
      },
      { status: 400 },
    );
  }

  if (
    Number(payment.amount) !==
      Number(
        subscription
          .plans
          .price_paise,
      ) ||
    payment.currency !==
      "INR"
  ) {
    return NextResponse.json(
      {
        error:
          "Razorpay Payment amount does not match the selected plan.",
      },
      { status: 400 },
    );
  }

  if (
    payment.status !==
    "captured"
  ) {
    return NextResponse.json(
      {
        error:
          `Payment is not captured yet. Current payment status: ${payment.status}.`,
      },
      { status: 409 },
    );
  }

  const activation =
    await activateOneTimeSubscription({
      admin,

      subscriptionId:
        subscription.id,

      razorpayOrderId:
        order.id,

      razorpayPaymentId:
        payment.id,

      paymentCreatedAt:
        payment.created_at,
    });

  if (!activation.ok) {
    return NextResponse.json(
      {
        error:
          activation.error,
      },
      {
        status:
          activation.status ||
          500,
      },
    );
  }

  return NextResponse.json({
    ok: true,

    status:
      "active",

    already_active:
      activation
        .alreadyActive,

    expires_at:
      activation
        .subscription
        .expires_at,
  });
}

// ----------------------------------------------------------------------------
// POST /api/billing/verify
// ----------------------------------------------------------------------------

async function handleVerify(request) {
  const user = await getUserFromRequest(request);

  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const admin = getSupabaseAdmin();

  let body;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const {
    razorpay_payment_id,
    razorpay_subscription_id,
    razorpay_signature,
  } = body || {};

  if (
    !razorpay_payment_id ||
    !razorpay_subscription_id ||
    !razorpay_signature
  ) {
    return NextResponse.json(
      {
        error:
          "Incomplete Razorpay verification data.",
      },
      { status: 400 },
    );
  }

  const {
    data: sub,
    error: subError,
  } = await admin
    .from("subscriptions")
    .select("*")
    .eq(
      "razorpay_subscription_id",
      razorpay_subscription_id,
    )
    .maybeSingle();

  if (subError) {
    return NextResponse.json(
      {
        error:
          `Subscription lookup failed: ${subError.message}`,
      },
      { status: 500 },
    );
  }

  if (
    !sub ||
    sub.user_id !== user.id
  ) {
    return NextResponse.json(
      {
        error:
          "Not your subscription",
      },
      { status: 403 },
    );
  }

  const secret =
    process.env.RAZORPAY_KEY_SECRET;

  if (!secret) {
    return NextResponse.json(
      {
        error:
          "Razorpay secret is not configured.",
      },
      { status: 500 },
    );
  }

  const generatedSignature =
    crypto
      .createHmac(
        "sha256",
        secret,
      )
      .update(
        `${razorpay_payment_id}|${razorpay_subscription_id}`,
      )
      .digest("hex");

  if (
    generatedSignature !==
    razorpay_signature
  ) {
    return NextResponse.json(
      {
        error:
          "Invalid Razorpay signature.",
      },
      { status: 400 },
    );
  }

  const rzp =
    getRazorpay();

  let providerSubscription;

  try {
    providerSubscription =
      await rzp.subscriptions.fetch(
        razorpay_subscription_id,
      );
  } catch (e) {
    return NextResponse.json(
      {
        error:
          `Unable to verify Razorpay subscription: ` +
          `${e?.error?.description || e?.message || "Unknown Razorpay error."}`,
      },
      { status: 500 },
    );
  }

  const patch = {
    status:
      providerSubscription.status ===
      "active"
        ? "active"
        : providerSubscription.status ||
          "active",

    razorpay_customer_id:
      providerSubscription.customer_id ||
      sub.razorpay_customer_id ||
      null,

    updated_at:
      new Date().toISOString(),
  };

  if (
    providerSubscription.current_start
  ) {
    patch.started_at =
      new Date(
        providerSubscription.current_start *
          1000,
      ).toISOString();
  }

  if (
    providerSubscription.current_end
  ) {
    patch.expires_at =
      new Date(
        providerSubscription.current_end *
          1000,
      ).toISOString();
  }

  const {
    error: updateError,
  } = await admin
    .from("subscriptions")
    .update(patch)
    .eq(
      "id",
      sub.id,
    )
    .eq(
      "user_id",
      user.id,
    );

  if (updateError) {
    return NextResponse.json(
      {
        error:
          `Unable to update subscription: ${updateError.message}`,
      },
      { status: 500 },
    );
  }

  return NextResponse.json({
    ok: true,
    status:
      patch.status,
  });
}

// ----------------------------------------------------------------------------
// POST /api/billing/cancel
//
// Normal user cancellation for an active subscription.
// This remains a cycle-end cancellation.
// ----------------------------------------------------------------------------
async function handleCancel(request) {
  const user = await getUserFromRequest(request);

  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const admin = getSupabaseAdmin();

  let body;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const {
    razorpay_subscription_id,
  } = body || {};

  if (!razorpay_subscription_id) {
    return NextResponse.json(
      {
        error:
          "Missing Razorpay subscription ID.",
      },
      { status: 400 },
    );
  }

  const {
    data: sub,
    error: subError,
  } = await admin
    .from("subscriptions")
    .select("*")
    .eq(
      "razorpay_subscription_id",
      razorpay_subscription_id,
    )
    .maybeSingle();

  if (subError) {
    return NextResponse.json(
      {
        error:
          `Subscription lookup failed: ${subError.message}`,
      },
      { status: 500 },
    );
  }

  if (
    !sub ||
    sub.user_id !== user.id
  ) {
    return NextResponse.json(
      {
        error:
          "Not your subscription",
      },
      { status: 403 },
    );
  }

  try {
    const rzp =
      getRazorpay();

    await rzp.subscriptions.cancel(
      razorpay_subscription_id,
      {
        cancel_at_cycle_end:
          1,
      },
    );
  } catch (e) {
    return NextResponse.json(
      {
        error:
          `Razorpay cancel failed: ` +
          `${e?.error?.description || e.message}`,
      },
      { status: 500 },
    );
  }

  await admin
    .from("subscriptions")
    .update({
      cancel_at_period_end:
        true,

      updated_at:
        new Date().toISOString(),
    })
    .eq(
      "razorpay_subscription_id",
      razorpay_subscription_id,
    );

  return NextResponse.json({
    ok: true,
  });
}

// ----------------------------------------------------------------------------
// POST /api/billing/cancel-pending
//
// Razorpay does not reliably allow an immediate Cancel API call while an
// authorization-only subscription is still in the initial `created` state.
// In that state there is no billing cycle to cancel. We therefore treat a
// dismissed Checkout as locally abandoned, while Razorpay's `expire_by`
// remains the provider-side safety net.
// ----------------------------------------------------------------------------

async function handleCancelPending(request) {
  const user = await getUserFromRequest(request);

  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const admin = getSupabaseAdmin();

  let body;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const {
    razorpay_subscription_id,
  } = body || {};

  if (!razorpay_subscription_id) {
    return NextResponse.json(
      {
        error:
          "Missing Razorpay subscription ID.",
      },
      { status: 400 },
    );
  }

  const {
    data: sub,
    error: subLookupError,
  } = await admin
    .from("subscriptions")
    .select(
      "id, user_id, razorpay_subscription_id, status, cancel_at_period_end",
    )
    .eq(
      "razorpay_subscription_id",
      razorpay_subscription_id,
    )
    .maybeSingle();

  if (subLookupError) {
    return NextResponse.json(
      {
        error:
          `Unable to find subscription: ${subLookupError.message}`,
      },
      { status: 500 },
    );
  }

  if (!sub) {
    return NextResponse.json(
      {
        error:
          "Subscription was not found.",
      },
      { status: 404 },
    );
  }

  if (
    sub.user_id !==
    user.id
  ) {
    return NextResponse.json(
      {
        error:
          "This subscription does not belong to the current user.",
      },
      { status: 403 },
    );
  }

  // Never use this endpoint to alter an active or unresolved payment state.
  if (
    sub.status !==
    "created"
  ) {
    return NextResponse.json({
      ok: true,
      cancelled: false,
      status:
        sub.status,
    });
  }

  let providerSubscription;

  try {
    const rzp =
      getRazorpay();

    providerSubscription =
      await rzp.subscriptions.fetch(
        razorpay_subscription_id,
      );
  } catch (e) {
    return NextResponse.json(
      {
        error:
          "Unable to check Razorpay subscription: " +
          `${e?.error?.description || e?.message || "Unknown Razorpay error."}`,
      },
      { status: 500 },
    );
  }

  if (
    providerSubscription.status ===
    "active"
  ) {
    return NextResponse.json({
      ok: true,
      cancelled: false,
      status:
        "active",
    });
  }

  if (
    providerSubscription.status ===
      "cancelled" ||
    providerSubscription.status ===
      "expired"
  ) {
    await admin
      .from("subscriptions")
      .update({
        status:
          providerSubscription.status,

        updated_at:
          new Date().toISOString(),
      })
      .eq(
        "id",
        sub.id,
      )
      .eq(
        "user_id",
        user.id,
      );

    return NextResponse.json({
      ok: true,

      cancelled:
        providerSubscription.status ===
        "cancelled",

      status:
        providerSubscription.status,
    });
  }

  if (
    providerSubscription.customer_id
  ) {
    return NextResponse.json({
      ok: true,
      cancelled: false,
      status:
        providerSubscription.status,
    });
  }

  const {
    error: updateError,
  } = await admin
    .from("subscriptions")
    .update({
      status:
        "cancelled",

      cancel_at_period_end:
        false,

      updated_at:
        new Date().toISOString(),
    })
    .eq(
      "id",
      sub.id,
    )
    .eq(
      "user_id",
      user.id,
    )
    .eq(
      "status",
      "created",
    );

  if (updateError) {
    return NextResponse.json(
      {
        error:
          `Unable to release pending subscription: ${updateError.message}`,
      },
      { status: 500 },
    );
  }

  return NextResponse.json({
    ok: true,

    cancelled:
      true,

    status:
      "cancelled",

    provider_status:
      providerSubscription.status,

    provider_action:
      "expire_by",
  });
}

// ----------------------------------------------------------------------------
// POST /api/webhooks/razorpay
// ----------------------------------------------------------------------------

async function handleRazorpayWebhook(request) {
  const rawBody =
    await request.text();

  const sig =
    request.headers.get(
      "x-razorpay-signature",
    ) || "";

  const secret =
    process.env.RAZORPAY_WEBHOOK_SECRET;

  if (!secret) {
    return NextResponse.json(
      {
        error:
          "Webhook secret not configured",
      },
      { status: 500 },
    );
  }

  const expected =
    crypto
      .createHmac(
        "sha256",
        secret,
      )
      .update(rawBody)
      .digest("hex");

  const a =
    Buffer.from(expected);

  const b =
    Buffer.from(sig);

  if (
    a.length !==
      b.length ||
    !crypto.timingSafeEqual(
      a,
      b,
    )
  ) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Signature mismatch",
      },
      { status: 401 },
    );
  }

  let evt;

  try {
    evt =
      JSON.parse(rawBody);
  } catch {
    return NextResponse.json(
      {
        error:
          "Bad JSON",
      },
      { status: 400 },
    );
  }

  const admin =
    getSupabaseAdmin();

  const sub =
    evt?.payload?.subscription?.entity;

  const pay =
    evt?.payload?.payment?.entity;

  const subjectId =
    sub?.id ||
    pay?.id ||
    "unknown";

  const razorpayEventId =
    request.headers.get(
      "x-razorpay-event-id",
    );

  const providerEventId =
    razorpayEventId ||
    `${evt.event}:${subjectId}:${evt.created_at}`;

  // Update subscription state.
  if (
    sub?.id &&
    evt.event.startsWith(
      "subscription.",
    )
  ) {
    const statusMap = {
      "subscription.activated":
        "active",

      "subscription.charged":
        "active",

      "subscription.pending":
        "past_due",

      "subscription.halted":
        "past_due",

      "subscription.cancelled":
        "cancelled",

      "subscription.completed":
        "expired",

      "subscription.expired":
        "expired",
    };

    const nextStatus =
      statusMap[evt.event] ||
      sub.status ||
      "active";

    const patch = {
      status:
        nextStatus,

      razorpay_customer_id:
        sub.customer_id ||
        undefined,

      updated_at:
        new Date().toISOString(),
    };

    if (
      sub.current_start
    ) {
      patch.started_at =
        new Date(
          sub.current_start *
            1000,
        ).toISOString();
    }

    if (
      sub.current_end
    ) {
      patch.expires_at =
        new Date(
          sub.current_end *
            1000,
        ).toISOString();
    }

    if (
      evt.event ===
      "subscription.cancelled"
    ) {
      patch.cancel_at_period_end =
        true;
    }

      const {
      error:
        subscriptionUpdateError,
    } = await admin
      .from("subscriptions")
      .update(patch)
      .eq(
        "razorpay_subscription_id",
        sub.id,
      );

    if (subscriptionUpdateError) {
      console.error(
        "Failed to update subscription from Razorpay webhook:",
        subscriptionUpdateError,
      );

      return NextResponse.json(
        {
          error:
            subscriptionUpdateError.message,
        },
        { status: 500 },
      );
    }
  }
      if (
    evt.event ===
      "payment.captured" &&
    pay?.id &&
    pay?.order_id
  ) {
    const {
      data:
        oneTimeSubscription,
      error:
        oneTimeLookupError,
    } = await admin
      .from("subscriptions")
      .select(
        "*, plans(id, name, price_paise, duration_days, features, billing_type)",
      )
      .eq(
        "razorpay_order_id",
        pay.order_id,
      )
      .maybeSingle();

    if (
      oneTimeLookupError
    ) {
      return NextResponse.json(
        {
          error:
            oneTimeLookupError.message,
        },
        { status: 500 },
      );
    }

    /*
     * Existing ₹149 subscription-related payment events
     * are not associated with an application Order record,
     * so they simply do not enter this branch.
     */
    if (
      oneTimeSubscription
    ) {
      if (
        oneTimeSubscription
          .plans
          ?.billing_type !==
        "one_time"
      ) {
        return NextResponse.json(
          {
            error:
              "Payment Order points to a non-one-time plan.",
          },
          { status: 400 },
        );
      }

      const rzp =
        getRazorpay();

      let order;

      try {
        order =
          await rzp.orders.fetch(
            pay.order_id,
          );
      } catch (e) {
        console.error(
          "Unable to fetch Razorpay Order for payment webhook:",
          e,
        );

        return NextResponse.json(
          {
            error:
              "Unable to verify Razorpay Order.",
          },
          { status: 500 },
        );
      }

      if (
        order.id !==
          oneTimeSubscription
            .razorpay_order_id ||
        Number(order.amount) !==
          Number(
            oneTimeSubscription
              .plans
              .price_paise,
          ) ||
        order.currency !==
          "INR"
      ) {
        return NextResponse.json(
          {
            error:
              "Razorpay Order does not match the stored one-time purchase.",
          },
          { status: 400 },
        );
      }

      if (
        pay.status !==
          "captured" ||
        Number(pay.amount) !==
          Number(
            oneTimeSubscription
              .plans
              .price_paise,
          ) ||
        pay.currency !==
          "INR" ||
        pay.order_id !==
          order.id
      ) {
        return NextResponse.json(
          {
            error:
              "Razorpay Payment does not match the stored one-time purchase.",
          },
          { status: 400 },
        );
      }

      const activation =
        await activateOneTimeSubscription({
          admin,

          subscriptionId:
            oneTimeSubscription.id,

          razorpayOrderId:
            order.id,

          razorpayPaymentId:
            pay.id,

          paymentCreatedAt:
            pay.created_at,
        });

      if (
        !activation.ok
      ) {
        return NextResponse.json(
          {
            error:
              activation.error,
          },
          {
            status:
              activation.status ||
              500,
          },
        );
      }
    }
  }
    const {
    error:
      eventInsertError,
  } = await admin
    .from("payment_events")
    .insert({
      provider:
        "razorpay",

      provider_event_id:
        providerEventId,

      event_type:
        evt.event,

      payload:
        evt,
    });

  if (eventInsertError) {
    if (
      eventInsertError.code ===
      "23505"
    ) {
      return NextResponse.json({
        ok: true,
        duplicate:
          true,
      });
    }

    return NextResponse.json(
      {
        error:
          eventInsertError.message,
      },
      { status: 500 },
    );
  }


  return NextResponse.json({
    ok: true,
  });
}

// ----------------------------------------------------------------------------
// DISPATCHER
// ----------------------------------------------------------------------------

async function dispatch(
  request,
  method,
) {
  const url =
    new URL(
      request.url,
    );

  const path =
    url.pathname.replace(
      /^\/api/,
      "",
    );

  if (
    method === "POST" &&
    path === "/attempt/create"
  ) {
    return handleCreateAttempt(
      request,
    );
  }

  if (
    method === "POST" &&
    path === "/attempt/submit"
  ) {
    return handleSubmitAttempt(
      request,
    );
  }

  if (method === "GET" && path === "/custom-test/papers") return handleCustomTestPapers(request);
  if (method === "POST" && path === "/custom-test/count") return handleCustomTestCount(request);

  if (method === "POST" && path === "/results/incorrect-practice") {
    return handleIncorrectPractice(request);
  }

  if (
    method === "POST" &&
    path === "/custom-test/create"
  ) {
    return handleCustomTestCreate(
      request,
    );
  }

  if (
    method === "POST" &&
    path === "/billing/create-subscription"
  ) {
    return handleCreateSubscription(
      request,
    );
  }

    if (
    method === "POST" &&
    path === "/billing/create-order"
  ) {
    return handleCreateOrder(
      request,
    );
  }

  if (
    method === "POST" &&
    path === "/billing/verify-order"
  ) {
    return handleVerifyOrder(
      request,
    );
  }

  if (
    method === "POST" &&
    path === "/billing/verify"
  ) {
    return handleVerify(
      request,
    );
  }

  if (
    method === "POST" &&
    path === "/billing/cancel"
  ) {
    return handleCancel(
      request,
    );
  }

  if (
    method === "POST" &&
    path === "/billing/cancel-pending"
  ) {
    return handleCancelPending(
      request,
    );
  }

  if (
    method === "POST" &&
    path === "/webhooks/razorpay"
  ) {
    return handleRazorpayWebhook(
      request,
    );
  }

  if (
    method === "GET" &&
    path === "/health"
  ) {
    return NextResponse.json({
      ok: true,
      ts:
        Date.now(),
    });
  }

  return NextResponse.json(
    {
      error:
        `No route for ${method} ${path}`,
    },
    { status: 404 },
  );
}

export async function GET(
  request,
) {
  return dispatch(
    request,
    "GET",
  );
}

export async function POST(
  request,
) {
  return dispatch(
    request,
    "POST",
  );
}

export async function PUT(
  request,
) {
  return dispatch(
    request,
    "PUT",
  );
}

export async function DELETE(
  request,
) {
  return dispatch(
    request,
    "DELETE",
  );
}