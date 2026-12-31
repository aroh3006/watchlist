// Cleanup for rows a test created. Every delete is limited to the ids the test
// itself recorded, so a test can never remove a row it did not create.
interface Deleter {
  deleteMany(args: { where: { id: { in: string[] } } }): Promise<unknown>;
}

export interface OwnedRows {
  userIds?: string[];
  showIds?: string[];
}

export async function deleteOwnedRows(
  db: { user: Deleter; show: Deleter },
  owned: OwnedRows
): Promise<void> {
  // Shows first: deleting a show cascades to its seasons and episodes.
  if (owned.showIds?.length) await db.show.deleteMany({ where: { id: { in: [...owned.showIds] } } });
  if (owned.userIds?.length) await db.user.deleteMany({ where: { id: { in: [...owned.userIds] } } });
}
