/** Canonicalize project roots for guards and per-project draft-cache keys. */
export function normalizeProjectRootIdentity(root) {
  const raw = String(root || '').trim()
  let normalized = raw.replace(/\\/g, '/')
  // Windows drive/UNC roots are case-insensitive; POSIX roots (including //) are not.
  const isWindowsPath = /^[a-z]:/i.test(normalized) || raw.startsWith('\\\\')
  if (isWindowsPath) normalized = normalized.toLowerCase()
  if (normalized.length > 1) normalized = normalized.replace(/\/+$/, '')
  if (/^[a-z]:$/i.test(normalized)) normalized += '/'
  return normalized
}

export function projectRootIdentityChanged(previousRoot, nextRoot) {
  return normalizeProjectRootIdentity(previousRoot) !== normalizeProjectRootIdentity(nextRoot)
}

export function goalDraftBelongsToProject(entry, project) {
  const draftProject = normalizeProjectRootIdentity(entry && entry.project)
  const targetProject = normalizeProjectRootIdentity(project)
  return Boolean(draftProject && targetProject && draftProject === targetProject)
}

/** Prefer the latest matching unsaved snapshot; never resurrect an older caller snapshot. */
export function selectGoalDraftForProject(cachedEntry, liveEntry, remoteDraft, project) {
  if (cachedEntry && cachedEntry.dirty === true && goalDraftBelongsToProject(cachedEntry, project)) return cachedEntry
  if (liveEntry && liveEntry.dirty === true && goalDraftBelongsToProject(liveEntry, project)) return liveEntry
  return { project, draft: remoteDraft, dirty: false }
}

/** In-memory, per-project cache for unsaved goal-card drafts. */
export function pendingGoalDraft(cache, project) {
  if (!cache || typeof cache.get !== 'function') return null
  const entry = cache.get(normalizeProjectRootIdentity(project))
  return entry && entry.dirty === true ? entry : null
}

export function storeGoalDraft(cache, entry) {
  if (cache && typeof cache.set === 'function' && entry && typeof entry.project === 'string') {
    cache.set(normalizeProjectRootIdentity(entry.project), entry)
  }
  return entry
}

/** Clear only the exact draft that was persisted; newer edits must remain cached. */
export function clearSavedGoalDraft(cache, project, savedDraft) {
  if (!cache || typeof cache.get !== 'function' || typeof cache.delete !== 'function') return false
  const key = normalizeProjectRootIdentity(project)
  const entry = cache.get(key)
  if (!entry || entry.draft !== savedDraft) return false
  cache.delete(key)
  return true
}
