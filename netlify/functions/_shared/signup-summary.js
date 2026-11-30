// Only aggregate counts leave the server. Never return or log user records.
async function signupSummary(auth, now = Date.now()) {
  const counts = { totalAccounts: 0, verifiedAccounts: 0, signups7Days: 0, signups30Days: 0 };
  let pageToken;
  const seen = new Set();
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const user of page.users) {
      counts.totalAccounts++;
      if (user.emailVerified === true) counts.verifiedAccounts++;
      const created = Date.parse(user.metadata?.creationTime);
      if (Number.isFinite(created) && created <= now) {
        if (created >= now - 7 * 86400000) counts.signups7Days++;
        if (created >= now - 30 * 86400000) counts.signups30Days++;
      }
    }
    pageToken = page.pageToken;
    // Fail rather than publish a partial count if pagination is broken or too large.
    if (pageToken && (seen.has(pageToken) || seen.size >= 99)) throw new Error('Account count unavailable.');
    if (pageToken) seen.add(pageToken);
  } while (pageToken);
  return { ...counts, checkedAt: new Date(now).toISOString() };
}

module.exports = { signupSummary };
