// Integration suites share (and TRUNCATE) one TEST_DATABASE_URL, so test files run serially.
export default {
  test: { fileParallelism: false },
};
