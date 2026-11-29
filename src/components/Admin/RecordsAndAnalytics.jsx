import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../supabase/client';
import { useAuth } from '../../contexts/AuthProvider';
import { useNavigate } from 'react-router-dom';
import { FaArrowLeft, FaChartBar, FaCalendarAlt, FaEnvelope, FaStar, FaSmile } from 'react-icons/fa';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  ArcElement,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';
import ChartDataLabels from 'chartjs-plugin-datalabels';
import { Pie, Bar } from 'react-chartjs-2';
import { getFriendlyErrorMessage } from '../../utils/friendlyMessages';
import { getAppointmentStatusLabel, isCancelledStatus } from '../../utils/statusLabels';
import { getAppointmentDateKey, localDateKey, isAppointmentInPast } from '../../utils/appointmentTime';
import { getEnquiryStatusGroup, ENQUIRY_STATUS_LABELS } from '../../utils/enquiryStatus';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  ArcElement,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  ChartDataLabels
);

const APPOINTMENT_COLUMNS = 'id, status, scheduled_date, time, created_at, cancelled_by_role';
const ENQUIRY_COLUMNS = 'id, status, created_at';
const FEEDBACK_COLUMNS = 'id, rating, feedback_type, created_at';

const RANGE_LABELS = {
  week: 'This Week',
  month: 'This Month',
  quarter: 'This Quarter',
  year: 'This Year',
  all: 'All Time',
};

const STATUS_ORDER = ['Pending', 'New time proposed', 'Confirmed', 'Completed', 'Cancelled', 'Rejected'];

const isMissingColumnError = (error) => {
  const msg = String(error?.message || '').toLowerCase();
  return error?.code === 'PGRST204' || error?.code === '42703' || msg.includes('column') || msg.includes('schema cache');
};

const selectWithFallback = async (table, columns) => {
  let { data, error } = await supabase.from(table).select(columns);
  if (error && isMissingColumnError(error)) {
    ({ data, error } = await supabase.from(table).select('*'));
  }
  if (error) throw error;
  return data || [];
};

const validRating = (row) => {
  const n = Number(row?.rating);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
};

const createdKey = (row) => (row?.created_at ? localDateKey(new Date(row.created_at)) : '');

const addDays = (date, days) => {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
};

const getPeriod = (range, now = new Date()) => {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (range === 'week') {
    const offset = (today.getDay() + 6) % 7;
    const start = addDays(today, -offset);
    return { start, end: addDays(start, 6) };
  }
  if (range === 'month') {
    return {
      start: new Date(today.getFullYear(), today.getMonth(), 1),
      end: new Date(today.getFullYear(), today.getMonth() + 1, 0),
    };
  }
  if (range === 'quarter') {
    const q = Math.floor(today.getMonth() / 3) * 3;
    return {
      start: new Date(today.getFullYear(), q, 1),
      end: new Date(today.getFullYear(), q + 3, 0),
    };
  }
  if (range === 'year') {
    return {
      start: new Date(today.getFullYear(), 0, 1),
      end: new Date(today.getFullYear(), 11, 31),
    };
  }
  return null;
};

const monthKeyOf = (dayKey) => dayKey.slice(0, 7);

const monthLabel = (monthKey) => {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
};

const dayLabel = (dayKey) =>
  new Date(`${dayKey}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

const buildBuckets = (range, period, allKeys) => {
  if (range === 'week' || range === 'month') {
    const keys = [];
    for (let d = new Date(period.start); d <= period.end; d = addDays(d, 1)) keys.push(localDateKey(d));
    return { daily: true, keys, labels: keys.map(dayLabel) };
  }

  let startMonth;
  let endMonth;
  if (period) {
    startMonth = new Date(period.start.getFullYear(), period.start.getMonth(), 1);
    endMonth = new Date(period.end.getFullYear(), period.end.getMonth(), 1);
  } else {
    const sorted = allKeys.filter(Boolean).sort();
    if (!sorted.length) return { daily: false, keys: [], labels: [] };
    const [fy, fm] = sorted[0].split('-').map(Number);
    const [ly, lm] = sorted[sorted.length - 1].split('-').map(Number);
    startMonth = new Date(fy, fm - 1, 1);
    endMonth = new Date(ly, lm - 1, 1);
  }

  const keys = [];
  for (let d = new Date(startMonth); d <= endMonth; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    keys.push(localDateKey(d).slice(0, 7));
  }
  return { daily: false, keys, labels: keys.map(monthLabel) };
};

const percent = (part, whole) => (whole > 0 ? Number(((part / whole) * 100).toFixed(1)) : null);

const formatPercent = (value) => (value == null ? '—' : `${value}%`);

export default function RecordsAndAnalytics() {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const userId = currentUser?.id;
  const [appointments, setAppointments] = useState([]);
  const [enquiries, setEnquiries] = useState([]);
  const [feedback, setFeedback] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [timeRange, setTimeRange] = useState('month');

  const deepSightBlue = "#2c7da0";
  const deepSightGreen = "#27ae60";
  const deepSightRed = "#e74c3c";
  const deepSightOrange = "#f39c12";
  const deepSightPurple = "#8e44ad";
  const deepSightTeal = "#1abc9c";
  const deepSightGrey = "#95a5a6";

  const COLORS = [deepSightBlue, deepSightRed, deepSightGreen, deepSightOrange, deepSightPurple, deepSightTeal];
  const STATUS_COLORS = {
    Pending: deepSightOrange,
    'New time proposed': deepSightPurple,
    Confirmed: deepSightBlue,
    Completed: deepSightGreen,
    Cancelled: deepSightGrey,
    Rejected: deepSightRed,
  };
  const ENQUIRY_COLORS = { new: deepSightOrange, read: deepSightBlue, resolved: deepSightGreen, other: deepSightGrey };

  const fetchData = useCallback(async () => {
    try {
      const [appointmentsData, enquiriesData, feedbackData] = await Promise.all([
        selectWithFallback('appointments', APPOINTMENT_COLUMNS),
        selectWithFallback('enquiries', ENQUIRY_COLUMNS),
        selectWithFallback('feedback', FEEDBACK_COLUMNS),
      ]);
      setAppointments(appointmentsData);
      setEnquiries(enquiriesData);
      setFeedback(feedbackData);
      setLoadError('');
    } catch (error) {
      setLoadError(getFriendlyErrorMessage(error, 'Could not load analytics. Please refresh the page.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!userId) return;
    fetchData();
  }, [userId, fetchData]);

  const period = getPeriod(timeRange);
  const startKey = period ? localDateKey(period.start) : '';
  const endKey = period ? localDateKey(period.end) : '';
  const inPeriod = (key) => Boolean(key) && (!period || (key >= startKey && key <= endKey));

  const rangeAppointments = appointments.filter((a) => inPeriod(getAppointmentDateKey(a.scheduled_date)));
  const rangeEnquiries = enquiries.filter((e) => inPeriod(createdKey(e)));
  const rangeFeedback = feedback.filter((f) => inPeriod(createdKey(f)));
  const ratedFeedback = rangeFeedback.filter((f) => validRating(f) != null);

  const buckets = buildBuckets(timeRange, period, [
    ...rangeAppointments.map((a) => getAppointmentDateKey(a.scheduled_date)),
    ...rangeEnquiries.map(createdKey),
    ...rangeFeedback.map(createdKey),
  ]);
  const bucketOf = (dayKey) => (buckets.daily ? dayKey : monthKeyOf(dayKey));
  const countByBucket = (rows, keyOf) => {
    const counts = Object.fromEntries(buckets.keys.map((k) => [k, 0]));
    rows.forEach((row) => {
      const key = keyOf(row);
      if (!key) return;
      const bucket = bucketOf(key);
      if (bucket in counts) counts[bucket] += 1;
    });
    return buckets.keys.map((k) => counts[k]);
  };

  const statusCount = {};
  rangeAppointments.forEach((apt) => {
    const label = getAppointmentStatusLabel(apt) || 'Other';
    statusCount[label] = (statusCount[label] || 0) + 1;
  });
  const statusLabels = [
    ...STATUS_ORDER.filter((label) => statusCount[label]),
    ...Object.keys(statusCount).filter((label) => !STATUS_ORDER.includes(label)),
  ];
  const appointmentStatusChart = {
    labels: statusLabels,
    datasets: [
      {
        data: statusLabels.map((label) => statusCount[label]),
        backgroundColor: statusLabels.map((label) => STATUS_COLORS[label] || deepSightGrey),
        borderColor: statusLabels.map((label) => (STATUS_COLORS[label] || deepSightGrey) + 'DD'),
        borderWidth: 1,
      },
    ],
  };

  const enquiryGroupCount = { new: 0, read: 0, resolved: 0, other: 0 };
  rangeEnquiries.forEach((enquiry) => {
    enquiryGroupCount[getEnquiryStatusGroup(enquiry)] += 1;
  });
  const enquiryGroups = Object.keys(enquiryGroupCount).filter((group) => enquiryGroupCount[group] > 0);
  const enquiryStatusChart = {
    labels: enquiryGroups.map((group) => ENQUIRY_STATUS_LABELS[group]),
    datasets: [
      {
        data: enquiryGroups.map((group) => enquiryGroupCount[group]),
        backgroundColor: enquiryGroups.map((group) => ENQUIRY_COLORS[group]),
        borderColor: enquiryGroups.map((group) => ENQUIRY_COLORS[group] + 'DD'),
        borderWidth: 1,
      },
    ],
  };

  const ratingCount = [0, 0, 0, 0, 0];
  ratedFeedback.forEach((fb) => {
    ratingCount[validRating(fb) - 1] += 1;
  });
  const ratingChart = {
    labels: ['1 Star', '2 Stars', '3 Stars', '4 Stars', '5 Stars'],
    datasets: [
      {
        label: 'Number of Ratings',
        data: ratingCount,
        backgroundColor: [deepSightRed, deepSightOrange, '#f1c40f', deepSightBlue, deepSightGreen],
      },
    ],
  };

  const typeCount = {};
  rangeFeedback.forEach((fb) => {
    const raw = String(fb.feedback_type || 'general').trim().toLowerCase() || 'general';
    const type = raw.charAt(0).toUpperCase() + raw.slice(1);
    typeCount[type] = (typeCount[type] || 0) + 1;
  });
  const typeChart = {
    labels: Object.keys(typeCount),
    datasets: [
      {
        data: Object.values(typeCount),
        backgroundColor: Object.keys(typeCount).map((_, i) => COLORS[i % COLORS.length]),
        borderColor: Object.keys(typeCount).map((_, i) => COLORS[i % COLORS.length] + 'DD'),
        borderWidth: 1,
      },
    ],
  };

  const totalAppointments = rangeAppointments.length;
  const completedAppointments = rangeAppointments.filter((a) => String(a.status || '').toLowerCase() === 'completed').length;
  const pastActiveAppointments = rangeAppointments.filter(
    (a) => !isCancelledStatus(a.status) && isAppointmentInPast(a)
  ).length;
  const completionRate = percent(completedAppointments, pastActiveAppointments);

  const totalEnquiries = rangeEnquiries.length;
  const resolvedEnquiries = enquiryGroupCount.resolved;
  const resolutionRate = percent(resolvedEnquiries, totalEnquiries);

  const positiveFeedback = ratedFeedback.filter((f) => validRating(f) >= 4).length;
  const satisfactionRate = percent(positiveFeedback, ratedFeedback.length);
  const averageRatingValue = ratedFeedback.length > 0
    ? ratedFeedback.reduce((sum, fb) => sum + validRating(fb), 0) / ratedFeedback.length
    : null;
  const averageRating = averageRatingValue == null ? '—' : averageRatingValue.toFixed(1);

  const appointmentKey = (a) => getAppointmentDateKey(a.scheduled_date);
  const appointmentTrend = countByBucket(rangeAppointments, appointmentKey);
  const enquiryTrend = countByBucket(rangeEnquiries, createdKey);

  const ratingTrend = buckets.keys.map((bucket) => {
    const rows = ratedFeedback.filter((fb) => {
      const key = createdKey(fb);
      return key && bucketOf(key) === bucket;
    });
    return rows.length ? Number((rows.reduce((sum, fb) => sum + validRating(fb), 0) / rows.length).toFixed(2)) : null;
  });

  const handleBackClick = () => {
    navigate('/admin-dashboard');
  };

  const trendTitle = buckets.daily ? 'Daily Trends' : 'Monthly Trends';

  const combinedTrendData = {
    labels: buckets.labels,
    datasets: [
      {
        label: 'Appointments',
        data: appointmentTrend,
        backgroundColor: deepSightBlue,
      },
      {
        label: 'Enquiries',
        data: enquiryTrend,
        backgroundColor: deepSightTeal,
      },
    ],
  };

  const correlationData = {
    labels: buckets.labels,
    datasets: [
      {
        type: 'bar',
        label: 'Appointments',
        data: appointmentTrend,
        backgroundColor: deepSightBlue,
        yAxisID: 'y',
      },
      {
        type: 'line',
        label: 'Avg. Rating',
        data: ratingTrend,
        borderColor: deepSightOrange,
        backgroundColor: deepSightOrange + '22',
        borderWidth: 2,
        fill: false,
        spanGaps: true,
        yAxisID: 'y1',
      },
    ],
  };

  const sumOf = (values) => values.reduce((a, b) => a + (Number(b) || 0), 0);

  const correlationOptions = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: {
      mode: 'index',
      intersect: false,
    },
    plugins: {
      datalabels: {
        display: false,
      },
    },
    scales: {
      y: {
        type: 'linear',
        display: true,
        position: 'left',
        beginAtZero: true,
        ticks: { precision: 0 },
        title: {
          display: true,
          text: 'Appointments',
        },
      },
      y1: {
        type: 'linear',
        display: true,
        position: 'right',
        min: 0,
        max: 5,
        title: {
          display: true,
          text: 'Average Rating',
        },
        grid: {
          drawOnChartArea: false,
        },
      },
    },
  };

  const pieChartOptions = {
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'bottom',
        labels: {
          padding: 20,
          usePointStyle: true,
        }
      },
      tooltip: {
        callbacks: {
          label: function(context) {
            const label = context.label || '';
            const value = context.parsed;
            const pct = percent(value, sumOf(context.dataset.data));
            return `${label}: ${value} (${formatPercent(pct)})`;
          }
        }
      },
      datalabels: {
        display: true,
        color: 'white',
        font: {
          weight: 'bold',
          size: 14
        },
        formatter: (value, context) => {
          const pct = percent(value, sumOf(context.dataset.data));
          return pct != null && pct > 5 ? `${pct}%` : '';
        },
        textAlign: 'center',
        anchor: 'center',
        align: 'center'
      }
    }
  };

  const barChartOptions = {
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'top',
      },
      tooltip: {
        callbacks: {
          label: function(context) {
            const label = context.dataset.label || '';
            const value = context.parsed.y;
            const pct = percent(value, sumOf(context.dataset.data));
            return `${label}: ${value} (${formatPercent(pct)})`;
          }
        }
      },
      datalabels: {
        display: true,
        color: '#333',
        font: {
          weight: 'bold',
          size: 12
        },
        formatter: (value, context) => {
          const pct = percent(value, sumOf(context.dataset.data));
          return value > 0 && pct != null ? `${pct}%` : '';
        },
        anchor: 'end',
        align: 'top',
        offset: 4
      }
    },
    scales: {
      y: {
        beginAtZero: true,
        ticks: { precision: 0 },
        title: {
          display: true,
          text: 'Count'
        }
      }
    }
  };

  const trendsOptions = {
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'top',
      },
      tooltip: {
        callbacks: {
          label: function(context) {
            const label = context.dataset.label || '';
            const value = context.parsed.y;
            const dataIndex = context.dataIndex;
            const bucketTotal = context.chart.data.datasets.reduce(
              (sum, dataset) => sum + (Number(dataset.data[dataIndex]) || 0),
              0
            );
            return `${label}: ${value} (${formatPercent(percent(value, bucketTotal))} of period total)`;
          }
        }
      },
      datalabels: {
        display: false
      }
    },
    scales: {
      y: {
        beginAtZero: true,
        ticks: { precision: 0 },
        title: {
          display: true,
          text: 'Count'
        }
      }
    }
  };

  const containerStyle = {
    fontFamily: "'Inter', sans-serif",
    background: "#f0f4f8",
    minHeight: "100vh",
    padding: "20px",
  };

  const contentStyle = {
    maxWidth: "1400px",
    margin: "0 auto",
  };

  const backButtonStyle = {
    background: "transparent",
    border: "none",
    cursor: "pointer",
    color: deepSightBlue,
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
    fontSize: "14px",
    fontWeight: "500",
    padding: "8px 16px",
    borderRadius: "8px",
    transition: "all 0.3s ease",
  };

  const headerCenteredStyle = {
    textAlign: "center",
    marginBottom: "30px",
  };

  const headerIconStyle = {
    width: "60px",
    height: "60px",
    backgroundColor: deepSightBlue,
    borderRadius: "50%",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    margin: "0 auto 1rem",
  };

  const statsContainerStyle = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))",
    gap: "15px",
    marginBottom: "20px",
  };

  const statCardStyle = (gradient) => ({
    background: gradient,
    color: "white",
    padding: "20px",
    borderRadius: "12px",
    textAlign: "center",
    boxShadow: "0 4px 12px rgba(0,0,0,0.1)",
  });

  const chartContainerStyle = {
    background: "white",
    boxShadow: "0 4px 12px rgba(0,0,0,0.1)",
    borderRadius: "12px",
    padding: "20px",
    marginBottom: "20px",
    minWidth: 0,
  };

  const chartStyle = {
    width: "100%",
    height: "350px",
    margin: "0 auto",
  };

  const chartGridStyle = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 450px), 1fr))",
    gap: "20px",
    marginBottom: "20px",
  };

  const emptyChartStyle = {
    ...chartStyle,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: "#95a5a6",
    fontSize: "0.95rem",
  };

  const tableWrapperStyle = {
    overflowX: "auto",
    backgroundColor: "white",
    borderRadius: "12px",
    boxShadow: "0 4px 12px rgba(0,0,0,0.1)",
    marginBottom: "20px",
  };

  const tableStyle = {
    width: "100%",
    borderCollapse: "collapse",
  };

  const thStyle = {
    background: `linear-gradient(135deg, ${deepSightBlue}, ${deepSightBlue}dd)`,
    color: "white",
    padding: "15px 12px",
    textAlign: "center",
    fontSize: "0.9rem",
    fontWeight: "600",
  };

  const tdStyle = {
    padding: "12px",
    borderBottom: "1px solid #e9ecef",
    textAlign: "center",
    fontSize: "0.85rem",
  };

  const selectStyle = {
    padding: "8px 12px",
    borderRadius: "8px",
    border: "2px solid #e1e5e9",
    fontSize: "0.9rem",
    backgroundColor: "white",
    cursor: "pointer",
    outline: "none",
  };

  const badgeStyle = (color) => ({
    display: "inline-block",
    padding: "4px 12px",
    borderRadius: "20px",
    fontSize: "0.75rem",
    fontWeight: "600",
    color: "white",
    backgroundColor: color,
  });

  const rateBadge = (value, goodAt, okAt) => {
    if (value == null) return <span style={badgeStyle(deepSightGrey)}>Not enough data</span>;
    if (value >= goodAt) return <span style={badgeStyle(deepSightGreen)}>Excellent</span>;
    if (value >= okAt) return <span style={badgeStyle(deepSightOrange)}>Good</span>;
    return <span style={badgeStyle(deepSightRed)}>Needs Attention</span>;
  };

  const periodText = period
    ? `${period.start.toLocaleDateString()} – ${period.end.toLocaleDateString()}`
    : 'All records';

  const hasAnyData = totalAppointments + totalEnquiries + rangeFeedback.length > 0;

  const renderChart = (hasData, chart) => (
    hasData ? <div style={chartStyle}>{chart}</div> : <div style={emptyChartStyle}>No data for this period</div>
  );

  if (loading) {
    return (
      <div style={containerStyle}>
        <div style={{ textAlign: "center", paddingTop: "50px" }}>
          <div style={{ width: "50px", height: "50px", border: `4px solid ${deepSightBlue}`, borderTopColor: "transparent", borderRadius: "50%", animation: "spin 1s linear infinite", margin: "0 auto" }}></div>
          <p style={{ marginTop: "10px", color: "#666" }}>Loading analytics data...</p>
        </div>
        <style>{`
          @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
        `}</style>
      </div>
    );
  }

  return (
    <div style={containerStyle}>
      <div style={contentStyle}>

        {/* Back Button Top Right */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '20px' }}>
          <button
            onClick={handleBackClick}
            style={backButtonStyle}
            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#e8f4f8"; }}
            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
          >
            <FaArrowLeft /> Back to Dashboard
          </button>
        </div>

        {/* Header Centered */}
        <div style={headerCenteredStyle}>
          <div style={headerIconStyle}>
            <FaChartBar size={30} color="white" />
          </div>
          <h1 style={{ color: '#2d3436', fontSize: '28px', margin: 0 }}>Analytics</h1>
          <p style={{ color: '#636e72', marginTop: '5px' }}>View system analytics and performance metrics</p>
        </div>

        {loadError && (
          <div role="alert" style={{ background: '#fdecea', color: '#b42318', padding: '12px 16px', borderRadius: '8px', marginBottom: '20px', textAlign: 'center' }}>
            {loadError}
          </div>
        )}

        {/* Time Range Selector */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '20px' }}>
          <span style={{ color: '#636e72', fontSize: '0.85rem' }}>{periodText}</span>
          <select
            aria-label="Time range"
            style={selectStyle}
            value={timeRange}
            onChange={(e) => setTimeRange(e.target.value)}
          >
            {Object.entries(RANGE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>

        {!hasAnyData && !loadError && (
          <div style={{ background: 'white', padding: '16px', borderRadius: '12px', marginBottom: '20px', textAlign: 'center', color: '#636e72' }}>
            No appointments, enquiries, or feedback were recorded for {RANGE_LABELS[timeRange].toLowerCase()}. Try a longer time range.
          </div>
        )}

        {/* Statistics Cards */}
        <div style={statsContainerStyle}>
          <div style={statCardStyle(`linear-gradient(135deg, ${deepSightBlue}, ${deepSightBlue}dd)`)}>
            <FaCalendarAlt size={32} style={{ marginBottom: "10px" }} />
            <div style={{ fontSize: "2rem", fontWeight: "bold" }}>{formatPercent(completionRate)}</div>
            <div style={{ fontSize: "0.85rem", opacity: 0.9 }}>Appointment Completion Rate</div>
            <div style={{ fontSize: "0.75rem", marginTop: "5px" }}>{completedAppointments} of {pastActiveAppointments} past appointments completed</div>
          </div>

          <div style={statCardStyle(`linear-gradient(135deg, ${deepSightTeal}, #16a085)`)}>
            <FaEnvelope size={32} style={{ marginBottom: "10px" }} />
            <div style={{ fontSize: "2rem", fontWeight: "bold" }}>{formatPercent(resolutionRate)}</div>
            <div style={{ fontSize: "0.85rem", opacity: 0.9 }}>Enquiry Resolution Rate</div>
            <div style={{ fontSize: "0.75rem", marginTop: "5px" }}>{resolvedEnquiries} of {totalEnquiries} resolved</div>
          </div>

          <div style={statCardStyle(`linear-gradient(135deg, ${deepSightGreen}, #219a52)`)}>
            <FaSmile size={32} style={{ marginBottom: "10px" }} />
            <div style={{ fontSize: "2rem", fontWeight: "bold" }}>{formatPercent(satisfactionRate)}</div>
            <div style={{ fontSize: "0.85rem", opacity: 0.9 }}>Patient Satisfaction</div>
            <div style={{ fontSize: "0.75rem", marginTop: "5px" }}>{positiveFeedback} of {ratedFeedback.length} ratings are 4 or 5 stars</div>
          </div>

          <div style={statCardStyle(`linear-gradient(135deg, ${deepSightOrange}, #e67e22)`)}>
            <FaStar size={32} style={{ marginBottom: "10px" }} />
            <div style={{ fontSize: "2rem", fontWeight: "bold" }}>{averageRating}{averageRatingValue != null ? '/5' : ''}</div>
            <div style={{ fontSize: "0.85rem", opacity: 0.9 }}>Average Rating</div>
            <div style={{ fontSize: "0.75rem", marginTop: "5px" }}>
              {ratedFeedback.length > 0 ? `From ${ratedFeedback.length} rating${ratedFeedback.length === 1 ? '' : 's'}` : 'No ratings yet'}
            </div>
          </div>
        </div>

        {/* KPI Table */}
        <div style={tableWrapperStyle}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={thStyle}>Metric</th>
                <th style={thStyle}>Count</th>
                <th style={thStyle}>Percentage</th>
                <th style={thStyle}>Status</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={tdStyle}>Appointments</td>
                <td style={tdStyle}><strong style={{ color: deepSightBlue }}>{totalAppointments}</strong></td>
                <td style={tdStyle}><strong style={{ color: deepSightGreen }}>{formatPercent(completionRate)} Completed</strong></td>
                <td style={tdStyle}>{rateBadge(completionRate, 70, 50)}</td>
              </tr>
              <tr>
                <td style={tdStyle}>Patient Enquiries</td>
                <td style={tdStyle}><strong style={{ color: deepSightTeal }}>{totalEnquiries}</strong></td>
                <td style={tdStyle}><strong style={{ color: deepSightGreen }}>{formatPercent(resolutionRate)} Resolved</strong></td>
                <td style={tdStyle}>{rateBadge(resolutionRate, 80, 50)}</td>
              </tr>
              <tr>
                <td style={tdStyle}>Feedback Received</td>
                <td style={tdStyle}><strong style={{ color: deepSightOrange }}>{rangeFeedback.length}</strong></td>
                <td style={tdStyle}><strong style={{ color: deepSightGreen }}>{formatPercent(satisfactionRate)} Positive</strong></td>
                <td style={tdStyle}>{rateBadge(averageRatingValue, 4, 3)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Charts Row 1 - Appointment & Enquiry Status */}
        <div style={chartGridStyle}>
          <div style={chartContainerStyle}>
            <h3 style={{ textAlign: "center", marginBottom: "15px", color: "#2d3436" }}>Appointment Status</h3>
            {renderChart(totalAppointments > 0, <Pie data={appointmentStatusChart} options={pieChartOptions} />)}
          </div>
          <div style={chartContainerStyle}>
            <h3 style={{ textAlign: "center", marginBottom: "15px", color: "#2d3436" }}>Enquiry Status</h3>
            {renderChart(totalEnquiries > 0, <Pie data={enquiryStatusChart} options={pieChartOptions} />)}
          </div>
        </div>

        {/* Trends Chart */}
        <div style={chartContainerStyle}>
          <h3 style={{ textAlign: "center", marginBottom: "15px", color: "#2d3436" }}>{trendTitle} (Appointments vs Enquiries)</h3>
          {renderChart(
            totalAppointments + totalEnquiries > 0,
            <Bar data={combinedTrendData} options={trendsOptions} />
          )}
        </div>

        {/* Charts Row 2 - Feedback Analysis */}
        <div style={chartGridStyle}>
          <div style={chartContainerStyle}>
            <h3 style={{ textAlign: "center", marginBottom: "15px", color: "#2d3436" }}>Rating Distribution</h3>
            {renderChart(ratedFeedback.length > 0, <Bar data={ratingChart} options={barChartOptions} />)}
          </div>
          <div style={chartContainerStyle}>
            <h3 style={{ textAlign: "center", marginBottom: "15px", color: "#2d3436" }}>Feedback Type Distribution</h3>
            {renderChart(rangeFeedback.length > 0, <Pie data={typeChart} options={pieChartOptions} />)}
          </div>
        </div>

        {/* Correlation Analysis Chart */}
        <div style={chartContainerStyle}>
          <h3 style={{ textAlign: "center", marginBottom: "15px", color: "#2d3436" }}>Correlation Analysis</h3>
          <p style={{ textAlign: "center", color: "#666", fontSize: "0.85rem", marginBottom: "20px" }}>
            Appointment volume compared with average patient rating for each {buckets.daily ? 'day' : 'month'}
          </p>
          {renderChart(
            totalAppointments + ratedFeedback.length > 0,
            <Bar data={correlationData} options={correlationOptions} />
          )}
          <div style={{ marginTop: "20px", padding: "15px", backgroundColor: "#f8f9fa", borderRadius: "8px" }}>
            <h4 style={{ marginBottom: "10px", color: "#2d3436" }}>Insights:</h4>
            <ul style={{ margin: 0, paddingLeft: "20px", color: "#666" }}>
              <li>Look for periods with many appointments but lower ratings</li>
              <li>Gaps in the rating line mean no ratings were given in that period</li>
              <li>Use busy periods to help plan staffing</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
