import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { supabase } from '../../supabase/client';
import { useNavigate } from 'react-router-dom';
import { FaArrowLeft, FaUsers, FaUser, FaCalendarAlt, FaPhone, FaEnvelope, FaChild, FaInfoCircle, FaMapMarkerAlt, FaSearch, FaChevronDown, FaChevronUp } from 'react-icons/fa';
import { getAppointmentDateKey, getAppointmentStart, isAppointmentInPast } from '../../utils/appointmentTime';
import { isCancelledStatus } from '../../utils/statusLabels';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import PatientBackground from './PatientBackground';
import {
  accountIdOf,
  formatDay,
  legacyBeneficiaryName,
  loadPeople,
  loadRecoveryLogs,
  medicalSummary,
  selectWithFallback,
  visitPerson,
} from './doctorData';

const VISIT_COLUMNS = 'id, patient_id, uid, beneficiary_id, patient_name, reason, status, scheduled_date, time';

const deepSightBlue = '#2c7da0';
const deepSightOrange = '#f39c12';

const formatDob = (value) => {
  const key = getAppointmentDateKey(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return '';
  return formatDay(key, { year: 'numeric', month: 'long', day: 'numeric' });
};

const infoRow = (Icon, color, text, alignTop = false) => (
  <div style={{ display: 'flex', alignItems: alignTop ? 'flex-start' : 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
    <Icon color={color} size={14} style={alignTop ? { marginTop: 3 } : undefined} />
    <span style={{ fontSize: '0.9rem' }}>{text}</span>
  </div>
);

export default function Profile() {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const userId = currentUser?.id;
  const [patients, setPatients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [logsUnavailable, setLogsUnavailable] = useState(false);
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;

    const fetchPatients = async () => {
      setLoading(true);
      setError('');
      try {
        const { data: rows, error: appointmentsError } = await selectWithFallback(
          (cols) => supabase.from('appointments').select(cols).eq('ophthalmologist_id', userId),
          VISIT_COLUMNS
        );
        if (appointmentsError) throw appointmentsError;

        const appointments = (rows || []).filter((a) => !isCancelledStatus(a.status));
        if (appointments.length === 0) {
          if (!cancelled) setPatients([]);
          return;
        }

        const [{ patientsById, beneficiariesById }, { logs, error: logsError }] = await Promise.all([
          loadPeople(
            appointments.map(accountIdOf),
            appointments.map((a) => a.beneficiary_id),
            { detailed: true }
          ),
          loadRecoveryLogs(appointments.map((a) => a.id)),
        ]);
        if (cancelled) return;
        setLogsUnavailable(Boolean(logsError));

        const logsByAppointment = {};
        logs.forEach((log) => {
          if (!logsByAppointment[log.appointment_id]) logsByAppointment[log.appointment_id] = [];
          logsByAppointment[log.appointment_id].push(log);
        });

        const records = new Map();
        appointments.forEach((appt) => {
          const person = visitPerson(appt, patientsById, beneficiariesById);
          const accountId = person.accountId;
          const legacyName = legacyBeneficiaryName(appt.reason);
          let key;
          if (appt.beneficiary_id) key = `ben-${appt.beneficiary_id}`;
          else if (person.isBeneficiary) key = `legacy-${accountId}-${legacyName.toLowerCase()}`;
          else if (accountId) key = `acc-${accountId}`;
          else return;

          if (!records.has(key)) {
            const account = patientsById[accountId];
            const beneficiary = appt.beneficiary_id ? beneficiariesById[appt.beneficiary_id] : null;
            const source = person.isBeneficiary ? beneficiary : account;
            records.set(key, {
              key,
              type: person.isBeneficiary ? 'beneficiary' : 'account_holder',
              name: person.name,
              relation: person.relation,
              bookedByName: person.bookedBy,
              bookedByEmail: person.isBeneficiary ? account?.email || '' : '',
              bookedByPhone: person.isBeneficiary ? account?.phone || '' : '',
              email: person.isBeneficiary ? '' : account?.email || '',
              phone: person.isBeneficiary ? '' : account?.phone || '',
              contactNumber: beneficiary?.contact_number || '',
              dob: source?.date_of_birth || '',
              gender: person.isBeneficiary ? '' : account?.gender || '',
              address: person.isBeneficiary ? '' : account?.address || '',
              medical: medicalSummary(source),
              medicalUnavailable: !source,
              logs: [],
              visits: 0,
              completed: 0,
              lastVisit: null,
              nextVisit: null,
            });
          }

          const record = records.get(key);
          record.visits += 1;
          if (appt.status === 'completed') record.completed += 1;
          record.logs.push(...(logsByAppointment[appt.id] || []));
          const start = getAppointmentStart(appt);
          if (start) {
            if (isAppointmentInPast(appt)) {
              if (!record.lastVisit || start > getAppointmentStart(record.lastVisit)) record.lastVisit = appt;
            } else if (!record.nextVisit || start < getAppointmentStart(record.nextVisit)) {
              record.nextVisit = appt;
            }
          }
        });

        const list = [...records.values()].map((record) => ({
          ...record,
          logs: record.logs.sort((a, b) =>
            String(b.date || b.created_at || '').localeCompare(String(a.date || a.created_at || ''))
          ),
        }));
        list.sort((a, b) => a.name.localeCompare(b.name));
        setPatients(list);
      } catch (err) {
        if (!cancelled) {
          setPatients([]);
          setError(getFriendlyErrorMessage(err, 'Could not load your patient records. Please try again.'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchPatients();
    return () => {
      cancelled = true;
    };
  }, [userId, reloadKey]);

  const shownPatients = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return patients;
    return patients.filter((p) =>
      [p.name, p.email, p.phone, p.bookedByName, p.relation].some((v) => String(v || '').toLowerCase().includes(q))
    );
  }, [patients, search]);

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f0f4f8', padding: '2rem' }}>
      <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
        <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
          <div style={{
            width: '70px',
            height: '70px',
            backgroundColor: deepSightBlue,
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 1rem'
          }}>
            <FaUsers size={35} color="white" />
          </div>
          <h1 style={{ color: '#2d3436', fontSize: '2rem', marginBottom: '0.5rem' }}>Patient Records</h1>
          <p style={{ color: '#636e72' }}>Everyone with an active or past visit with you, including beneficiaries</p>
        </div>

        {!loading && !error && patients.length > 0 && (
          <div style={{ position: 'relative', maxWidth: '420px', margin: '0 auto 1.5rem' }}>
            <FaSearch style={{ position: 'absolute', left: '14px', top: '13px', color: '#999' }} size={13} />
            <input
              type="text"
              placeholder="Search by name, email, phone or account holder..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{
                width: '100%',
                padding: '10px 14px 10px 36px',
                border: '1px solid #dfe6e9',
                borderRadius: '50px',
                boxSizing: 'border-box',
                outline: 'none',
              }}
            />
          </div>
        )}

        {loading ? (
          <div style={{ textAlign: 'center', padding: '3rem' }}>
            <p>Loading patients...</p>
          </div>
        ) : error ? (
          <div style={{
            backgroundColor: 'white',
            borderRadius: '16px',
            padding: '2rem',
            textAlign: 'center',
            boxShadow: '0 2px 10px rgba(0,0,0,0.08)'
          }}>
            <p style={{ color: '#c0392b', marginTop: 0 }}>{error}</p>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              style={{
                padding: '0.6rem 1.4rem',
                backgroundColor: deepSightBlue,
                color: 'white',
                border: 'none',
                borderRadius: '50px',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              Try again
            </button>
          </div>
        ) : patients.length === 0 ? (
          <div style={{
            backgroundColor: 'white',
            borderRadius: '16px',
            padding: '3rem',
            textAlign: 'center',
            boxShadow: '0 2px 10px rgba(0,0,0,0.08)'
          }}>
            <FaUsers size={48} color="#ccc" />
            <h3 style={{ color: '#636e72', marginTop: '1rem' }}>No Patient Records</h3>
            <p style={{ color: '#999' }}>You have no patients yet. When patients book appointments with you, they will appear here.</p>
          </div>
        ) : shownPatients.length === 0 ? (
          <p style={{ textAlign: 'center', color: '#636e72' }}>No patients match “{search}”.</p>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(350px, 1fr))', gap: '1rem', alignItems: 'start' }}>
            {shownPatients.map((patient) => {
              const isBen = patient.type === 'beneficiary';
              const accent = isBen ? deepSightOrange : deepSightBlue;
              const dob = formatDob(patient.dob);
              const isOpen = expanded === patient.key;
              return (
                <div
                  key={patient.key}
                  style={{
                    backgroundColor: 'white',
                    borderRadius: '16px',
                    padding: '1.5rem',
                    boxShadow: '0 2px 10px rgba(0,0,0,0.08)',
                    borderLeft: `4px solid ${accent}`
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                    <div style={{
                      width: '50px',
                      height: '50px',
                      backgroundColor: accent,
                      borderRadius: '50%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}>
                      {isBen ? <FaChild size={24} color="white" /> : <FaUser size={24} color="white" />}
                    </div>
                    <div>
                      <h3 style={{ margin: 0, color: '#2d3436' }}>{patient.name || 'Patient'}</h3>
                      <p style={{ margin: 0, color: '#999', fontSize: '0.85rem' }}>
                        {isBen ? `Beneficiary${patient.relation ? ` (${patient.relation})` : ''}` : 'Registered Patient'}
                      </p>
                    </div>
                  </div>

                  <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid #eee' }}>
                    {isBen ? (
                      <>
                        <div style={{
                          backgroundColor: '#fff3e0',
                          padding: '8px',
                          borderRadius: '8px',
                          marginBottom: '10px',
                          fontSize: '12px',
                          color: '#b9770e'
                        }}>
                          <FaInfoCircle size={12} style={{ marginRight: '5px' }} />
                          Booked by {patient.bookedByName}
                          {patient.bookedByEmail ? ` · ${patient.bookedByEmail}` : ''}
                          {patient.bookedByPhone ? ` · ${patient.bookedByPhone}` : ''}
                        </div>
                        {patient.contactNumber && infoRow(FaPhone, accent, `Contact: ${patient.contactNumber}`)}
                        {dob && infoRow(FaCalendarAlt, accent, `DOB: ${dob}`)}
                      </>
                    ) : (
                      <>
                        {patient.email && infoRow(FaEnvelope, accent, patient.email)}
                        {patient.phone && infoRow(FaPhone, accent, patient.phone)}
                        {dob && infoRow(FaCalendarAlt, accent, `DOB: ${dob}`)}
                        {patient.gender && infoRow(FaUser, accent, `Gender: ${patient.gender}`)}
                        {patient.address && infoRow(FaMapMarkerAlt, accent, patient.address, true)}
                      </>
                    )}

                    <div style={{ fontSize: '0.85rem', color: '#636e72', marginTop: '0.5rem', lineHeight: 1.6 }}>
                      {patient.visits} visit{patient.visits === 1 ? '' : 's'} with you
                      {patient.completed ? ` · ${patient.completed} completed` : ''}
                      {patient.lastVisit && <div>Last visit: {formatDay(patient.lastVisit.scheduled_date)}</div>}
                      {patient.nextVisit && <div>Next visit: {formatDay(patient.nextVisit.scheduled_date)}</div>}
                    </div>

                    <button
                      type="button"
                      onClick={() => setExpanded(isOpen ? null : patient.key)}
                      style={{
                        marginTop: '0.75rem',
                        background: 'transparent',
                        border: `1px solid ${accent}`,
                        color: accent,
                        borderRadius: '8px',
                        padding: '0.45rem 0.8rem',
                        cursor: 'pointer',
                        fontWeight: 600,
                        fontSize: '0.85rem',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.4rem',
                      }}
                    >
                      {isOpen ? <FaChevronUp size={11} /> : <FaChevronDown size={11} />}
                      {isOpen ? 'Hide' : 'Show'} medical info & recovery logs
                      {patient.logs.length ? ` (${patient.logs.length})` : ''}
                    </button>

                    {isOpen && (
                      <div style={{ marginTop: '0.75rem' }}>
                        <PatientBackground
                          medical={patient.medical}
                          logs={patient.logs}
                          unavailable={patient.medicalUnavailable}
                        />
                        {logsUnavailable && (
                          <p style={{ color: '#b9770e', fontSize: '0.8rem', marginBottom: 0 }}>
                            Recovery logs could not be loaded right now.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div style={{ marginTop: '2rem', textAlign: 'center' }}>
          <button
            onClick={() => navigate('/ophthalmologist-dashboard')}
            style={{
              padding: '0.7rem 1.5rem',
              backgroundColor: 'transparent',
              color: deepSightBlue,
              border: `2px solid ${deepSightBlue}`,
              borderRadius: '50px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.5rem'
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.backgroundColor = deepSightBlue;
              e.currentTarget.style.color = 'white';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.backgroundColor = 'transparent';
              e.currentTarget.style.color = deepSightBlue;
            }}
          >
            <FaArrowLeft /> Back to Dashboard
          </button>
        </div>
      </div>
    </div>
  );
}
