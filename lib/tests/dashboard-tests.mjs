// Preserve the caller's existing exam-date ordering for published tests.
export function isOwnCustomTest(test, userId) {
  return Boolean(userId) && test.is_user_generated === true &&
    test.test_type === 'custom' && test.created_by === userId
}

export function splitDashboardTests(tests, userId) {
  const published = tests.filter(test => test.status === 'published')
  const availableTests = published.filter(test => test.is_user_generated === false)
  const myCustomTests = published.filter(test => isOwnCustomTest(test, userId))
    .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) ||
      String(a.id).localeCompare(String(b.id)))
  return { availableTests, myCustomTests }
}
