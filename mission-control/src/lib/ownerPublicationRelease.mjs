export async function confirmOwnerPublicationRelease({ reviewHash, review, purge, release }) {
  const reviewed = await review();
  if (!reviewed.preview.hash || reviewed.preview.hash !== reviewHash) {
    return { error: "The listing records changed. Review them again." };
  }
  if (!(await purge({ withdrawal: true })).purged) {
    return { error: "The public catalogue refresh could not be confirmed. The hold is still in place." };
  }
  const latest = await review();
  if (latest.preview.hash !== reviewHash) return { error: "The listing records changed. Review them again." };
  if (!(await release(latest))) return { error: "Could not confirm the release. Refresh before retrying." };
  return { message: "Publication hold released. The account can publish again." };
}
