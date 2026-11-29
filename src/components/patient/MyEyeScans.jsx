import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../supabase/client';
import { useAuth } from '../../contexts/AuthProvider';
import { FaEye, FaDownload, FaExpand, FaClock, FaCheckCircle, FaFileImage, FaCalendarAlt, FaUserMd, FaUser } from 'react-icons/fa';
import { localDateKey } from '../../utils/appointmentTime';
import { getScanImageUrls } from '../../utils/scanImages';
import { doctorTitle } from '../../utils/personNames';
import { markPatientNoticesSeen } from '../../utils/patientNotices';
import { useToast } from '../common/ToastContainer';
import { isPatientVisibleScan } from '../../utils/scanVisibility';
import { fetchOwnBeneficiaries, isScanReviewed, scanPersonLabel } from './patientData';
import { usePatientScanAlerts } from './usePatientAlerts';

export default function MyEyeScans() {
  const { currentUser } = useAuth();
  const { addToast } = useToast();
  const [eyeScans, setEyeScans] = useState([]);
  const [imageUrls, setImageUrls] = useState({});
  const [beneficiaries, setBeneficiaries] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selectedImage, setSelectedImage] = useState(null);
  const [filterStatus, setFilterStatus] = useState('all');
  const [sortOrder, setSortOrder] = useState('recent');
  const [dateRange, setDateRange] = useState('all');
  const [exactDate, setExactDate] = useState('');

  const deepSightBlue = '#2c7da0';
  const deepSightBlueLight = '#e8f4f8';
  const deepSightGreen = '#27ae60';
  const deepSightOrange = '#f39c12';

  const fetchEyeScans = useCallback(async () => {
    if (!currentUser) return;
    const { data, error } = await supabase
      .from('eye_scans')
      .select('*')
      .eq('patient_id', currentUser.id)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching eye scans:', error);
      setLoadError('We could not load your eye scans right now. Please refresh the page to try again.');
      setLoading(false);
      return;
    }

    const scans = (data || []).filter(isPatientVisibleScan);
    setLoadError('');
    setEyeScans(scans);
    setLoading(false);
    markPatientNoticesSeen(
      currentUser.id,
      'scans',
      scans.filter((scan) => !isScanReviewed(scan)).map((scan) => scan.id)
    );
    setImageUrls(await getScanImageUrls(scans));
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser) {
      setLoading(false);
      return;
    }
    fetchEyeScans();
    fetchOwnBeneficiaries(currentUser.id).then(setBeneficiaries);
  }, [currentUser, fetchEyeScans]);

  usePatientScanAlerts(currentUser?.id, fetchEyeScans);

  const getStatusBadge = (scan) =>
    isScanReviewed(scan)
      ? { icon: <FaCheckCircle size={14} />, text: 'Reviewed', color: deepSightGreen }
      : { icon: <FaClock size={14} />, text: 'Awaiting review', color: deepSightOrange };

  const uploadedAt = (scan) => scan.created_at || scan.updated_at || '';

  const scanDay = (scan) => {
    const raw = uploadedAt(scan);
    return raw ? localDateKey(new Date(raw)) : '';
  };

  const matchesDate = (scan) => {
    const day = scanDay(scan);
    if (!day) return dateRange === 'all' && !exactDate;
    if (exactDate) return day === exactDate;
    if (dateRange === 'all') return true;
    const today = new Date();
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const scanDate = new Date(`${day}T00:00:00`);
    if (dateRange === 'today') return scanDate.getTime() === start.getTime();
    if (dateRange === 'week') {
      const weekAgo = new Date(start);
      weekAgo.setDate(start.getDate() - 6);
      return scanDate >= weekAgo && scanDate <= start;
    }
    if (dateRange === 'month') {
      return scanDate.getFullYear() === start.getFullYear() && scanDate.getMonth() === start.getMonth();
    }
    return true;
  };

  const matchesStatus = (scan) => {
    if (filterStatus === 'reviewed') return isScanReviewed(scan);
    if (filterStatus === 'awaiting') return !isScanReviewed(scan);
    return true;
  };

  const filteredScans = eyeScans
    .filter(matchesStatus)
    .filter(matchesDate)
    .sort((a, b) => {
      const aTime = new Date(uploadedAt(a) || 0).getTime();
      const bTime = new Date(uploadedAt(b) || 0).getTime();
      return sortOrder === 'oldest' ? aTime - bTime : bTime - aTime;
    });

  const downloadScan = async (scan) => {
    const url = imageUrls[scan.id];
    if (!url) {
      addToast('This scan image is not available right now. Please try again later.', 'warning');
      return;
    }
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('download failed');
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `eye-scan-${scanDay(scan) || scan.id}.${(blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      console.error('Error downloading scan:', err);
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const filterButtonStyle = (value) => ({
    padding: '0.5rem 1.5rem',
    backgroundColor: filterStatus === value ? deepSightBlue : 'white',
    color: filterStatus === value ? 'white' : '#636e72',
    border: `1px solid ${deepSightBlue}`,
    borderRadius: '50px',
    cursor: 'pointer',
    transition: 'all 0.3s ease'
  });

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '60vh', flexDirection: 'column' }}>
        <div style={{ width: '40px', height: '40px', border: `4px solid ${deepSightBlueLight}`, borderTop: `4px solid ${deepSightBlue}`, borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
        <p style={{ marginTop: '1rem', color: '#636e72' }}>Loading your eye scans...</p>
        <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto', padding: '2rem' }}>
      {/* Header */}
      <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
        <FaEye size={48} color={deepSightBlue} />
        <h1 style={{ color: '#2d3436', marginTop: '0.5rem' }}>My Eye Scans</h1>
        <p style={{ color: '#636e72' }}>Eye scan images uploaded by your ophthalmologist</p>
      </div>

      {loadError && (
        <div style={{ marginBottom: '1.5rem', padding: '0.75rem 1rem', backgroundColor: '#f8d7da', color: '#721c24', borderRadius: '10px', textAlign: 'center' }}>
          {loadError}
        </div>
      )}

      {/* Filters */}
      <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center', marginBottom: '2rem', flexWrap: 'wrap' }}>
        <button onClick={() => setFilterStatus('all')} style={filterButtonStyle('all')}>
          All Scans
        </button>
        <button onClick={() => setFilterStatus('awaiting')} style={filterButtonStyle('awaiting')}>
          Awaiting review
        </button>
        <button onClick={() => setFilterStatus('reviewed')} style={filterButtonStyle('reviewed')}>
          Reviewed
        </button>
      </div>

      <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', marginBottom: '2rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <select
          value={sortOrder}
          onChange={(e) => setSortOrder(e.target.value)}
          style={{ padding: '0.55rem 0.9rem', border: `1px solid ${deepSightBlue}`, borderRadius: '10px', backgroundColor: 'white', color: '#2d3436' }}
        >
          <option value="recent">Just scanned first</option>
          <option value="oldest">Oldest scan first</option>
        </select>
        <select
          value={dateRange}
          onChange={(e) => {
            setDateRange(e.target.value);
            setExactDate('');
          }}
          style={{ padding: '0.55rem 0.9rem', border: `1px solid ${deepSightBlue}`, borderRadius: '10px', backgroundColor: 'white', color: '#2d3436' }}
        >
          <option value="all">All dates</option>
          <option value="today">Today</option>
          <option value="week">Last 7 days</option>
          <option value="month">This month</option>
        </select>
        <input
          type="date"
          value={exactDate}
          max={localDateKey()}
          onChange={(e) => {
            setExactDate(e.target.value);
            if (e.target.value) setDateRange('all');
          }}
          style={{ padding: '0.5rem 0.75rem', border: `1px solid ${deepSightBlue}`, borderRadius: '10px', backgroundColor: 'white', color: '#2d3436' }}
        />
      </div>

      {/* Scans Grid */}
      {filteredScans.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '3rem', backgroundColor: '#f8f9fa', borderRadius: '16px' }}>
          <FaFileImage size={48} color="#bdc3c7" />
          <h3 style={{ color: '#636e72', marginTop: '1rem' }}>No eye scans found</h3>
          <p style={{ color: '#95a5a6' }}>
            {eyeScans.length === 0
              ? 'Your ophthalmologist will upload scans during your appointments'
              : 'No scans match these filters. Try another date or status.'}
          </p>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(350px, 1fr))', gap: '1.5rem' }}>
          {filteredScans.map((scan) => {
            const status = getStatusBadge(scan);
            const imageUrl = imageUrls[scan.id];
            const reviewed = isScanReviewed(scan);
            return (
              <div
                key={scan.id}
                style={{
                  backgroundColor: 'white',
                  borderRadius: '16px',
                  overflow: 'hidden',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
                  transition: 'transform 0.3s ease'
                }}
                onMouseOver={(e) => e.currentTarget.style.transform = 'translateY(-4px)'}
                onMouseOut={(e) => e.currentTarget.style.transform = 'translateY(0)'}
              >
                {/* Image Preview */}
                <div
                  style={{
                    height: '200px',
                    backgroundColor: '#f0f4f8',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: imageUrl ? 'pointer' : 'default',
                    backgroundImage: imageUrl ? `url(${imageUrl})` : 'none',
                    backgroundSize: 'cover',
                    backgroundPosition: 'center'
                  }}
                  onClick={() => imageUrl && setSelectedImage(imageUrl)}
                >
                  {!imageUrl && <FaFileImage size={48} color="#bdc3c7" />}
                </div>

                {/* Info */}
                <div style={{ padding: '1.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                    <span style={{ color: '#636e72', fontSize: '0.85rem', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <FaCalendarAlt /> {uploadedAt(scan)
                        ? `Scanned ${new Date(uploadedAt(scan)).toLocaleString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`
                        : 'Scan time unknown'}
                      {scan.scan_date && String(scan.scan_date).slice(0, 10) !== scanDay(scan)
                        ? ` · visit date ${String(scan.scan_date).slice(0, 10)}`
                        : ''}
                    </span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', color: status.color, fontSize: '0.85rem' }}>
                      {status.icon} {status.text}
                    </span>
                  </div>

                  <p style={{ fontWeight: '600', color: '#2d3436', marginBottom: '0.35rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <FaUser /> {scanPersonLabel(scan, beneficiaries)}
                  </p>
                  <p style={{ color: '#636e72', marginBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem' }}>
                    <FaUserMd /> {doctorTitle({ full_name: scan.ophthalmologist_name }, 'Your ophthalmologist')}
                  </p>

                  {reviewed ? (
                    <div style={{ backgroundColor: '#e8f8f0', padding: '0.5rem', borderRadius: '8px', marginBottom: '0.75rem' }}>
                      <span style={{ fontSize: '0.8rem', color: '#1e7a46', fontWeight: 600 }}>
                        Doctor diagnosis: {scan.diagnosis}
                      </span>
                    </div>
                  ) : (
                    <div style={{ backgroundColor: '#fff7e6', padding: '0.5rem', borderRadius: '8px', marginBottom: '0.75rem' }}>
                      <span style={{ fontSize: '0.8rem', color: '#b7791f', fontWeight: 600 }}>
                        Awaiting ophthalmologist review. Your result will appear here and in My Reports once your ophthalmologist has reviewed this scan.
                      </span>
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1rem' }}>
                    <button
                      onClick={() => imageUrl && setSelectedImage(imageUrl)}
                      disabled={!imageUrl}
                      style={{
                        flex: 1,
                        padding: '0.5rem',
                        backgroundColor: imageUrl ? deepSightBlue : '#95a5a6',
                        color: 'white',
                        border: 'none',
                        borderRadius: '8px',
                        cursor: imageUrl ? 'pointer' : 'not-allowed',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.5rem',
                        fontSize: '0.85rem'
                      }}
                    >
                      <FaExpand size={12} /> View Full Size
                    </button>
                    {imageUrl && (
                      <button
                        type="button"
                        onClick={() => downloadScan(scan)}
                        style={{
                          flex: 1,
                          padding: '0.5rem',
                          backgroundColor: 'transparent',
                          color: deepSightBlue,
                          border: `1px solid ${deepSightBlue}`,
                          borderRadius: '8px',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '0.5rem',
                          fontSize: '0.85rem'
                        }}
                      >
                        <FaDownload size={12} /> Download
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Image Modal */}
      {selectedImage && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            cursor: 'pointer'
          }}
          onClick={() => setSelectedImage(null)}
        >
          <img src={selectedImage} alt="Eye Scan" style={{ maxWidth: '90%', maxHeight: '90%', borderRadius: '8px' }} />
        </div>
      )}
    </div>
  );
}
