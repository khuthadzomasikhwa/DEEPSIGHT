import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { FaArrowLeft, FaBell, FaExclamationCircle } from "react-icons/fa";
import { supabase } from "../supabase/client";
import { ANNOUNCEMENT_COLUMNS, currentAnnouncements, getAnnouncementExpiry } from "../utils/announcements";
import { getFriendlyErrorMessage } from "../utils/friendlyMessages";

const deepSightBlue = "#2c7da0";
const deepSightBlueDark = "#1d5d7e";
const deepSightBlueLight = "#e8f4f8";
const deepSightRed = "#e74c3c";

const formatDate = (value) => {
  if (!value) return "Recent";
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? "Recent"
    : d.toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" });
};

const formatExpiry = (item) => {
  const expiry = getAnnouncementExpiry(item);
  if (!expiry) return "";
  return `${formatDate(expiry)} at ${expiry.toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" })}`;
};

export default function Announcements() {
  const navigate = useNavigate();
  const [announcements, setAnnouncements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const fetchAnnouncements = async () => {
      try {
        const { data, error: fetchError } = await supabase
          .from("announcements")
          .select(ANNOUNCEMENT_COLUMNS)
          .order("created_at", { ascending: false });

        if (fetchError) throw fetchError;
        if (!cancelled) {
          setAnnouncements(currentAnnouncements(data));
          setError("");
        }
      } catch (err) {
        if (!cancelled) {
          setError(getFriendlyErrorMessage(err, "Could not load announcements. Please refresh the page."));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchAnnouncements();
    return () => {
      cancelled = true;
    };
  }, []);

  const messageBox = (text, color = "#636e72") => (
    <div style={{ textAlign: "center", padding: "48px 20px", color }}>
      {text}
    </div>
  );

  const renderBody = () => {
    if (loading) return messageBox("Loading announcements...");
    if (error) return messageBox(error, deepSightRed);
    if (announcements.length === 0) {
      return (
        <div style={{ textAlign: "center", padding: "48px 20px" }}>
          <FaBell size={40} color="#cfd8dc" style={{ marginBottom: "12px" }} />
          <h3 style={{ margin: "0 0 6px 0", color: "#2d3436" }}>No announcements yet</h3>
          <p style={{ margin: 0, color: "#636e72" }}>Check back later for updates from the clinic.</p>
        </div>
      );
    }

    return (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))", gap: "16px", padding: "24px" }}>
        {announcements.map((a) => {
          const expiryText = formatExpiry(a);
          return (
            <div
              key={a.id}
              style={{
                display: "flex",
                flexDirection: "column",
                background: "white",
                border: "1px solid #e9ecef",
                borderLeft: `4px solid ${a.important ? deepSightRed : deepSightBlue}`,
                borderRadius: "12px",
                boxShadow: "0 2px 8px rgba(0,0,0,0.05)",
                overflow: "hidden",
              }}
            >
              <div style={{ padding: "18px 20px", flex: 1 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "10px", marginBottom: "8px" }}>
                  <h3 style={{ margin: 0, fontSize: "1.1rem", color: deepSightBlueDark, overflowWrap: "anywhere" }}>{a.title}</h3>
                  {a.important && (
                    <span style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                      flexShrink: 0,
                      padding: "4px 10px",
                      borderRadius: "20px",
                      fontSize: "0.75rem",
                      fontWeight: 600,
                      backgroundColor: `${deepSightRed}20`,
                      color: deepSightRed,
                    }}>
                      <FaExclamationCircle size={11} /> Important
                    </span>
                  )}
                </div>
                <p style={{ margin: 0, color: "#2d3436", lineHeight: 1.6, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{a.content}</p>
              </div>
              <div style={{ padding: "10px 20px", backgroundColor: "#f8fafc", borderTop: "1px solid #eef2f5", fontSize: "0.8rem", color: "#636e72" }}>
                <div>Posted: {formatDate(a.created_at)}</div>
                {expiryText && <div>Available until: {expiryText}</div>}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div style={{ minHeight: "100vh", background: `linear-gradient(135deg, ${deepSightBlueLight} 0%, #e9ecef 100%)`, padding: "24px" }}>
      <div style={{ maxWidth: "900px", margin: "0 auto" }}>
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "16px" }}>
          <button
            type="button"
            onClick={() => navigate("/patient-dashboard")}
            style={{
              background: "transparent",
              border: "none",
              color: deepSightBlueDark,
              cursor: "pointer",
              fontWeight: 600,
              display: "flex",
              alignItems: "center",
              gap: "8px",
              padding: "8px 0",
            }}
          >
            <FaArrowLeft /> Back to Dashboard
          </button>
        </div>

        <div style={{ background: "white", borderRadius: "20px", boxShadow: "0 16px 40px rgba(44,125,160,0.12)", overflow: "hidden" }}>
          <div style={{ background: `linear-gradient(135deg, ${deepSightBlue} 0%, ${deepSightBlueDark} 100%)`, color: "white", padding: "28px", textAlign: "center" }}>
            <FaBell size={34} style={{ marginBottom: "10px" }} />
            <h1 style={{ margin: "0 0 6px 0", fontSize: "1.75rem" }}>Announcements</h1>
            <p style={{ margin: 0, opacity: 0.9 }}>Latest news and updates from the DeepSight clinic</p>
          </div>
          {renderBody()}
        </div>
      </div>
    </div>
  );
}
