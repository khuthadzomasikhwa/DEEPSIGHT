import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from '../../supabase/client';
import { FaChartLine, FaExclamationTriangle } from 'react-icons/fa';
import { localDateKey } from '../../utils/appointmentTime';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';

const emptyRecovery = () => ({
  painLevel: 3,
  swelling: false,
  medicationTaken: false,
  notes: '',
  date: localDateKey(),
});

const formatLogDate = (value) => {
  const key = String(value || '').slice(0, 10);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(key) ? new Date(`${key}T12:00:00`) : new Date(value);
  return Number.isNaN(d.getTime())
    ? 'Date not set'
    : d.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' });
};

export default function PostTreatmentTracker({ appointmentId, ophthalmologistId, visitDay = '' }) {
  const { currentUser } = useAuth();
  const [recoveryData, setRecoveryData] = useState(emptyRecovery);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [recoveryLogs, setRecoveryLogs] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(false);

  const deepSightBlue = '#2c7da0';
  const deepSightBlueLight = '#e8f4f8';
  const deepSightGreen = '#27ae60';
  const deepSightRed = '#e74c3c';

  const fetchRecoveryLogs = useCallback(async () => {
    if (!appointmentId || !currentUser?.id) return;
    const { data, error: fetchError } = await supabase
      .from('recovery_logs')
      .select('*')
      .eq('appointment_id', appointmentId)
      .eq('patient_id', currentUser.id)
      .order('date', { ascending: false });

    if (fetchError) {
      console.error('Error fetching recovery logs:', fetchError);
      setError('We could not load your recovery history right now. Please try again later.');
      return;
    }
    setRecoveryLogs(data || []);
  }, [appointmentId, currentUser?.id]);

  useEffect(() => {
    if (!appointmentId || !currentUser?.id) return undefined;

    setLoading(true);
    fetchRecoveryLogs().finally(() => setLoading(false));

    const channel = supabase
      .channel(`recovery_logs_${appointmentId}_${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'recovery_logs',
          filter: `appointment_id=eq.${appointmentId}`,
        },
        () => fetchRecoveryLogs()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [appointmentId, currentUser?.id, fetchRecoveryLogs]);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setRecoveryData(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : name === 'painLevel' ? Number(value) : value
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitted(false);

    if (!recoveryData.date || recoveryData.date > localDateKey()) {
      setError('Please choose today or an earlier date.');
      return;
    }
    if (visitDay && recoveryData.date < visitDay) {
      setError('Recovery can only be logged from the visit day onward.');
      return;
    }

    setSubmitting(true);
    try {
      const { error: insertError } = await supabase
        .from('recovery_logs')
        .insert({
          appointment_id: appointmentId,
          patient_id: currentUser.id,
          ophthalmologist_id: ophthalmologistId || null,
          pain_level: Number(recoveryData.painLevel),
          swelling: !!recoveryData.swelling,
          medication_taken: !!recoveryData.medicationTaken,
          notes: recoveryData.notes.trim() || null,
          date: recoveryData.date,
          created_at: new Date().toISOString()
        });

      if (insertError) throw insertError;

      setSubmitted(true);
      setRecoveryData(emptyRecovery());
      setShowForm(false);
      await fetchRecoveryLogs();
    } catch (err) {
      console.error('Error submitting recovery data:', err);
      setError(getFriendlyErrorMessage(err, 'We could not save your recovery update. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const checkForAlerts = () => {
    if (recoveryLogs.length === 0) return null;
    
    const latestLog = recoveryLogs[0];
    if (latestLog.pain_level >= 7) {
      return (
        <div style={{ backgroundColor: '#f8d7da', color: deepSightRed, padding: '1rem', borderRadius: '12px', marginBottom: '1rem', borderLeft: `4px solid ${deepSightRed}` }}>
          <strong><FaExclamationTriangle /> High pain level reported ({latestLog.pain_level}/10)!</strong> Please contact the clinic if this persists.
        </div>
      );
    }
    
    if (recoveryLogs.length >= 3) {
      const recentLogs = recoveryLogs.slice(0, 3);
      if (recentLogs.every(log => log.pain_level >= 5)) {
        return (
          <div style={{ backgroundColor: '#fff3cd', color: '#856404', padding: '1rem', borderRadius: '12px', marginBottom: '1rem', borderLeft: `4px solid #ffc107` }}>
            <strong><FaExclamationTriangle /> Persistent pain detected.</strong> Consider contacting the clinic for advice.
          </div>
        );
      }
    }
    return null;
  };

  if (!appointmentId) {
    return <div style={{ color: '#636e72', padding: '1rem', textAlign: 'center' }}>No appointment selected for tracking</div>;
  }

  return (
    <div style={{ padding: '1rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
        <FaChartLine color={deepSightBlue} />
        <h5 style={{ margin: 0, color: '#2d3436' }}>Recovery Tracker</h5>
      </div>
      <p style={{ margin: '0 0 1rem', color: '#636e72', fontSize: '0.9rem' }}>
        Log how your eyes feel after this visit. Your ophthalmologist can see these updates.
      </p>
      
      {checkForAlerts()}

      {submitted && !showForm && (
        <div style={{ color: deepSightGreen, marginBottom: '1rem' }}>Recovery update saved.</div>
      )}
      {error && !showForm && <div style={{ color: deepSightRed, marginBottom: '1rem' }}>{error}</div>}
      
      {loading ? (
        <p>Loading recovery history...</p>
      ) : recoveryLogs.length > 0 ? (
        <div style={{ marginBottom: '1rem' }}>
          <h6 style={{ color: '#2d3436', marginBottom: '0.5rem' }}>Your Recovery Progress:</h6>
          <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
            {recoveryLogs.map((log) => (
              <div key={log.id} style={{ backgroundColor: deepSightBlueLight, padding: '0.75rem', borderRadius: '8px', marginBottom: '0.5rem' }}>
                <div><strong>Date:</strong> {formatLogDate(log.date)}</div>
                <div><strong>Pain Level:</strong> {log.pain_level}/10</div>
                <div><strong>Swelling:</strong> {log.swelling ? 'Yes' : 'No'}</div>
                <div><strong>Medication Taken:</strong> {log.medication_taken ? 'Yes' : 'No'}</div>
                {log.notes && <div><strong>Notes:</strong> {log.notes}</div>}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <p style={{ color: '#636e72' }}>No recovery data logged yet.</p>
      )}

      {showForm ? (
        <form onSubmit={handleSubmit} style={{ marginTop: '1rem' }}>
          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.25rem', fontWeight: '600', color: '#2d3436' }}>Date</label>
            <input
              type="date"
              name="date"
              value={recoveryData.date}
              onChange={handleChange}
              required
              min={visitDay || undefined}
              max={localDateKey()}
              style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: `1px solid #e0e4e8` }}
            />
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.25rem', fontWeight: '600', color: '#2d3436' }}>Pain Level (1-10): {recoveryData.painLevel}/10</label>
            <input
              type="range"
              min="1"
              max="10"
              name="painLevel"
              value={recoveryData.painLevel}
              onChange={handleChange}
              style={{ width: '100%' }}
            />
          </div>

          <div style={{ marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <input
              type="checkbox"
              id="swelling"
              name="swelling"
              checked={recoveryData.swelling}
              onChange={handleChange}
            />
            <label htmlFor="swelling" style={{ margin: 0 }}>Experiencing swelling</label>
          </div>

          <div style={{ marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <input
              type="checkbox"
              id="medicationTaken"
              name="medicationTaken"
              checked={recoveryData.medicationTaken}
              onChange={handleChange}
            />
            <label htmlFor="medicationTaken" style={{ margin: 0 }}>Took prescribed medication</label>
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', marginBottom: '0.25rem', fontWeight: '600', color: '#2d3436' }}>Additional Notes</label>
            <textarea
              name="notes"
              value={recoveryData.notes}
              onChange={handleChange}
              placeholder="Describe your symptoms or any concerns"
              rows={3}
              style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: `1px solid #e0e4e8` }}
            />
          </div>

          {error && <div style={{ color: deepSightRed, marginBottom: '1rem' }}>{error}</div>}

          <div style={{ display: 'flex', gap: '1rem' }}>
            <button type="submit" className="btn" disabled={submitting} style={{ backgroundColor: deepSightBlue, color: 'white', border: 'none', borderRadius: '50px', padding: '0.5rem 1rem', cursor: submitting ? 'wait' : 'pointer', opacity: submitting ? 0.7 : 1 }}>
              {submitting ? 'Submitting...' : 'Submit Recovery Update'}
            </button>
            <button 
              type="button" 
              className="btn"
              onClick={() => {
                setShowForm(false);
                setError('');
              }}
              disabled={submitting}
              style={{ backgroundColor: 'transparent', color: deepSightBlue, border: `1px solid ${deepSightBlue}`, borderRadius: '50px', padding: '0.5rem 1rem', cursor: 'pointer' }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button 
          className="btn"
          onClick={() => {
            setShowForm(true);
            setSubmitted(false);
            setError('');
          }}
          style={{ backgroundColor: deepSightBlue, color: 'white', border: 'none', borderRadius: '50px', padding: '0.5rem 1rem', cursor: 'pointer' }}
        >
          Log Recovery Update
        </button>
      )}
    </div>
  );
}
