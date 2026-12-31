const AVATAR_GRADIENTS = [
  'from-brand-500 to-indigo-600',
  'from-sky-500 to-blue-600',
  'from-emerald-500 to-teal-600',
  'from-violet-500 to-purple-600',
  'from-amber-500 to-orange-600',
  'from-rose-500 to-pink-600',
];

export async function sha256Hex(input: string): Promise<string> {
  const normalized = input.trim().toLowerCase();
  if (!normalized || typeof globalThis.crypto?.subtle === 'undefined') {
    return '';
  }
  const encoded = new TextEncoder().encode(normalized);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function getEmailDisplayName(email?: string | null, fullName?: string | null): string {
  const cleanName = fullName?.trim();
  if (cleanName) return cleanName;
  const cleanEmail = email?.trim();
  if (!cleanEmail) return 'Student';
  const localPart = cleanEmail.split('@')[0] || 'Student';
  return localPart.charAt(0).toUpperCase() + localPart.slice(1);
}

export function getInitials(nameOrEmail?: string | null): string {
  const raw = (nameOrEmail ?? '').trim();
  if (!raw) return 'U';
  const base = raw.includes('@') ? raw.split('@')[0] : raw;
  const words = base
    .replace(/[._-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'U';
  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function getAvatarGradient(seed?: string | null): string {
  const s = (seed ?? '').trim().toLowerCase();
  if (!s) return AVATAR_GRADIENTS[0];
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  }
  return AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length];
}

export function buildGravatarUrl(sha256EmailHash?: string | null, size = 160): string | null {
  const hash = sha256EmailHash?.trim();
  if (!hash) return null;
  return `https://www.gravatar.com/avatar/${hash}?d=404&s=${size}`;
}

export function resolveUserAvatarCandidates(params: {
  profileAvatarUrl?: string | null;
  metadataAvatarUrl?: string | null;
  metadataPicture?: string | null;
  sha256EmailHash?: string | null;
}): string[] {
  const candidates: string[] = [];
  const pushUnique = (val?: string | null) => {
    const trimmed = typeof val === 'string' ? val.trim() : '';
    if (trimmed && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  pushUnique(params.profileAvatarUrl);
  pushUnique(params.metadataAvatarUrl);
  pushUnique(params.metadataPicture);
  pushUnique(buildGravatarUrl(params.sha256EmailHash));

  return candidates;
}
