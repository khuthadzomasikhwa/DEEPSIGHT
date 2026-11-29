import React from 'react';

/** Small red unread count pill for dashboards / nav. */
export default function UnreadBadge({ count, style = {} }) {
  const n = Number(count) || 0;
  if (n <= 0) return null;

  return (
    <span
      style={{
        minWidth: 22,
        height: 22,
        borderRadius: 11,
        background: '#e74c3c',
        color: 'white',
        fontSize: 11,
        fontWeight: 700,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0 6px',
        lineHeight: 1,
        boxShadow: '0 1px 4px rgba(231,76,60,0.35)',
        ...style,
      }}
      aria-label={`${n} unread messages`}
    >
      {n > 99 ? '99+' : n}
    </span>
  );
}
