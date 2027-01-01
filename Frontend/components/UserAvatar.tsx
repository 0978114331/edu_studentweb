import { useEffect, useMemo, useState } from 'react';
import {
  getAvatarGradient,
  getEmailDisplayName,
  getInitials,
  resolveUserAvatarCandidates,
  sha256Hex,
} from '@/lib/userAvatar';

interface UserAvatarProps {
  email?: string | null;
  fullName?: string | null;
  profileAvatarUrl?: string | null;
  userMetadata?: Record<string, unknown> | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
};

export default function UserAvatar({
  email,
  fullName,
  profileAvatarUrl,
  userMetadata,
  size = 'sm',
  className = '',
}: UserAvatarProps) {
  const [emailHash, setEmailHash] = useState<string>('');
  const [failedIdx, setFailedIdx] = useState(0);

  useEffect(() => {
    let active = true;
    setFailedIdx(0);
    const lowerEmail = email?.trim().toLowerCase() ?? '';
    if (!lowerEmail || lowerEmail.endsWith('@edu.app') || lowerEmail.endsWith('@example.com')) {
      setEmailHash('');
      return;
    }
    sha256Hex(lowerEmail).then((hash) => {
      if (active) setEmailHash(hash);
    });
    return () => {
      active = false;
    };
  }, [email]);

  const candidates = useMemo(() => {
    const metadataAvatarUrl =
      typeof userMetadata?.avatar_url === 'string' ? userMetadata.avatar_url : null;
    const metadataPicture =
      typeof userMetadata?.picture === 'string' ? userMetadata.picture : null;
    return resolveUserAvatarCandidates({
      profileAvatarUrl,
      metadataAvatarUrl,
      metadataPicture,
      sha256EmailHash: emailHash,
    });
  }, [profileAvatarUrl, userMetadata, emailHash]);

  useEffect(() => {
    setFailedIdx(0);
  }, [candidates.length]);

  const activeUrl = candidates[failedIdx];
  const displayName = getEmailDisplayName(email, fullName);
  const initials = getInitials(fullName || email);
  const gradient = getAvatarGradient(email || fullName);
  const sizeCls = SIZE_CLASSES[size];

  if (activeUrl) {
    return (
      <img
        src={activeUrl}
        alt={displayName}
        referrerPolicy="no-referrer"
        onError={() => setFailedIdx((idx) => idx + 1)}
        className={`${sizeCls} rounded-full object-cover ring-2 ring-white/80 dark:ring-slate-800 shrink-0 ${className}`}
      />
    );
  }

  return (
    <span
      aria-label={displayName}
      className={`${sizeCls} rounded-full bg-gradient-to-br ${gradient} text-white font-bold grid place-items-center ring-2 ring-white/80 dark:ring-slate-800 shrink-0 select-none ${className}`}
    >
      {initials}
    </span>
  );
}
