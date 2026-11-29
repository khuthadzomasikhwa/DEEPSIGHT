import React from 'react';
import { FaNotesMedical, FaChartLine } from 'react-icons/fa';
import { formatDay } from './doctorData';

const deepSightBlue = '#2c7da0';

/** Medical background + recent recovery logs, shown wherever the doctor reviews a patient. */
export default function PatientBackground({ medical = [], logs = [], loading = false, unavailable = false, compact = false }) {
  if (loading) {
    return <p style={{ color: '#636e72', fontSize: '0.88rem', margin: '0.5rem 0' }}>Loading patient background…</p>;
  }

  const shownLogs = compact ? logs.slice(0, 3) : logs.slice(0, 6);

  return (
    <div style={{ display: 'grid', gap: '0.75rem' }}>
      <div style={{ backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '0.85rem 1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, color: '#1e293b', marginBottom: '0.5rem', fontSize: '0.9rem' }}>
          <FaNotesMedical color={deepSightBlue} /> Medical information
        </div>
        {unavailable ? (
          <p style={{ margin: 0, color: '#64748b', fontSize: '0.85rem' }}>Medical information is not available for this patient.</p>
        ) : medical.length === 0 ? (
          <p style={{ margin: 0, color: '#64748b', fontSize: '0.85rem' }}>The patient has not added any medical information yet.</p>
        ) : (
          <div style={{ display: 'grid', gap: '0.3rem' }}>
            {medical.map((item) => (
              <div key={item.label} style={{ fontSize: '0.86rem', color: '#334155' }}>
                <strong>{item.label}:</strong> {item.value}
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '0.85rem 1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, color: '#1e293b', marginBottom: '0.5rem', fontSize: '0.9rem' }}>
          <FaChartLine color={deepSightBlue} /> Recovery logs
        </div>
        {shownLogs.length === 0 ? (
          <p style={{ margin: 0, color: '#64748b', fontSize: '0.85rem' }}>No recovery logs from this patient yet.</p>
        ) : (
          <div style={{ display: 'grid', gap: '0.4rem' }}>
            {shownLogs.map((log) => (
              <div
                key={log.id}
                style={{
                  fontSize: '0.84rem',
                  color: '#334155',
                  borderLeft: `3px solid ${Number(log.pain_level) >= 7 ? '#e74c3c' : deepSightBlue}`,
                  paddingLeft: '0.6rem',
                }}
              >
                <strong>{formatDay(log.date || log.created_at)}</strong>
                {' · '}Pain {log.pain_level ?? '—'}/10
                {log.swelling ? ' · swelling' : ''}
                {log.medication_taken ? ' · medication taken' : ' · medication not taken'}
                {log.notes ? <div style={{ color: '#64748b' }}>{log.notes}</div> : null}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
