import { useNavigate } from "react-router-dom";
import {
  FaEye,
  FaEnvelope,
  FaMapMarkerAlt,
  FaCalendarAlt,
  FaUserMd,
  FaShieldAlt,
  FaClock,
} from "react-icons/fa";
import { useState, useEffect } from "react";
import { supabase } from "../supabase/client";
import { ANNOUNCEMENT_COLUMNS, currentAnnouncements } from "../utils/announcements";
import { CLINIC_HOURS_TEXT } from "../utils/appointmentTime";
import { useAuth } from "../contexts/AuthProvider";

const CLINIC_EMAIL = "deepsight.support@gmail.com";

export default function Welcome() {
  const navigate = useNavigate();
  const { user, role, loading } = useAuth();
  const [announcements, setAnnouncements] = useState([]);

  // CRITICAL: Redirect already logged-in users to their dashboard
  useEffect(() => {
    if (!loading && user) {
      if (role === 'patient') {
        navigate('/patient-dashboard', { replace: true });
      } else if (role === 'ophthalmologist') {
        navigate('/ophthalmologist-dashboard', { replace: true });
      } else if (role === 'admin') {
        navigate('/admin-dashboard', { replace: true });
      }
    }
  }, [user, role, loading, navigate]);

  // Fetch announcements from Supabase
  useEffect(() => {
    let cancelled = false;
    const fetchAnnouncements = async () => {
      const { data, error } = await supabase
        .from('announcements')
        .select(ANNOUNCEMENT_COLUMNS)
        .order('created_at', { ascending: false });

      if (!cancelled) setAnnouncements(error ? [] : currentAnnouncements(data));
    };

    fetchAnnouncements();
    return () => {
      cancelled = true;
    };
  }, []);

  // Show loading state while checking auth
  if (loading) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #f5f7fa 0%, #c3cfe2 100%)',
      }}>
        <div style={{ textAlign: 'center' }}>
          <FaEye size={48} color="#2c7da0" style={{ animation: 'pulse 1s infinite' }} />
          <p style={{ marginTop: '1rem', color: '#636e72' }}>Loading...</p>
          <style>
            {`
              @keyframes pulse {
                0% { opacity: 0.6; transform: scale(1); }
                50% { opacity: 1; transform: scale(1.1); }
                100% { opacity: 0.6; transform: scale(1); }
              }
            `}
          </style>
        </div>
      </div>
    );
  }

  // Navigation functions
  const goToSelectRole = () => {
    navigate("/select-role");
  };

  const goToAbout = () => {
    navigate("/about");
  };

  const goToPatientSignIn = () => {
    navigate("/patient-signin");
  };

  const goToContact = () => {
    navigate("/contact");
  };

  return (
    <div className="welcome-page">
      {/* Hero Section */}
      <div
        className="welcome-hero"
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "linear-gradient(135deg, #f5f7fa 0%, #c3cfe2 100%)",
          textAlign: "center",
          padding: "2rem",
          position: "relative",
          overflow: "hidden",
        }}
      >
        <div className="hero-content" style={{ position: "relative", zIndex: 2 }}>
          <div style={{ display: "flex", justifyContent: "center", marginBottom: "1.5rem" }}>
            <FaEye style={{ fontSize: "4rem", color: "#2c7da0" }} />
          </div>
          <h1 style={{ fontSize: "clamp(2rem, 7vw, 3.5rem)", marginBottom: "1rem", color: "#2d3436" }}>
            Welcome to DeepSight
          </h1>
          <p style={{ fontSize: "clamp(1.1rem, 3.5vw, 1.5rem)", marginBottom: "2.5rem", color: "#636e72" }}>
            Your trusted partner for comprehensive eye care
          </p>
          <div 
            style={{ 
              display: "flex", 
              flexDirection: "row",
              gap: "1rem", 
              justifyContent: "center", 
              alignItems: "center",
              flexWrap: "wrap"
            }}
          >
            <button
              onClick={goToSelectRole}
              style={{
                padding: "1rem 2rem",
                fontSize: "1rem",
                backgroundColor: "#2c7da0",
                color: "white",
                border: "none",
                borderRadius: "50px",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "0.5rem",
                boxShadow: "0 4px 12px rgba(44, 125, 160, 0.3)",
                transition: "all 0.3s ease",
              }}
              onMouseOver={(e) => {
                e.currentTarget.style.backgroundColor = "#1d5d7e";
                e.currentTarget.style.transform = "translateY(-2px)";
              }}
              onMouseOut={(e) => {
                e.currentTarget.style.backgroundColor = "#2c7da0";
                e.currentTarget.style.transform = "translateY(0)";
              }}
            >
              <FaEye /> Get Started
            </button>
            <button
              onClick={goToAbout}
              style={{
                padding: "1rem 2rem",
                fontSize: "1rem",
                backgroundColor: "transparent",
                color: "#2c7da0",
                border: "2px solid #2c7da0",
                borderRadius: "50px",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                transition: "all 0.3s ease",
              }}
              onMouseOver={(e) => {
                e.currentTarget.style.backgroundColor = "#2c7da0";
                e.currentTarget.style.color = "white";
              }}
              onMouseOut={(e) => {
                e.currentTarget.style.backgroundColor = "transparent";
                e.currentTarget.style.color = "#2c7da0";
              }}
            >
              Learn More
            </button>
          </div>
        </div>
      </div>

      {/* Announcements Section */}
      <div className="announcements-section" style={{ padding: "5rem 2rem", backgroundColor: "#f8f9fa", textAlign: "center" }}>
        <h2 style={{ fontSize: "2.5rem", marginBottom: "3rem", color: "#2d3436" }}>
          Latest Announcements
        </h2>

        {announcements.length === 0 ? (
          <p style={{ color: "#636e72", fontSize: "1.2rem" }}>
            No announcements at the moment. Check back later!
          </p>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))",
              gap: "2rem",
              maxWidth: "1200px",
              margin: "0 auto",
            }}
          >
            {announcements.map((a) => (
              <div
                key={a.id}
                style={{
                  padding: "2rem",
                  borderRadius: "12px",
                  boxShadow: "0 5px 15px rgba(0,0,0,0.08)",
                  backgroundColor: "white",
                  textAlign: "left",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: "0.75rem" }}>
                  <h3 style={{ color: "#2c7da0", marginBottom: "1rem", overflowWrap: "anywhere" }}>{a.title}</h3>
                  {a.important && (
                    <span
                      style={{
                        backgroundColor: "#e74c3c",
                        color: "white",
                        padding: "2px 8px",
                        borderRadius: "6px",
                        fontSize: "0.8rem",
                        alignSelf: "center",
                      }}
                    >
                      Important
                    </span>
                  )}
                </div>
                <p style={{ color: "#636e72", marginBottom: "1rem", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{a.content}</p>
                <small style={{ color: "#999" }}>
                  Posted: {a.created_at ? new Date(a.created_at).toLocaleDateString() : 'Recent'}
                </small>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Conditions we detect */}
      <div
        className="conditions-section"
        style={{
          padding: "5rem 2rem",
          backgroundColor: "white",
          textAlign: "center",
        }}
      >
        <h2 style={{ fontSize: "2.5rem", marginBottom: "1rem", color: "#2d3436" }}>
          Conditions We Help Detect
        </h2>
        <p style={{ fontSize: "1.1rem", marginBottom: "3rem", color: "#636e72", maxWidth: "700px", margin: "0 auto 3rem" }}>
          Our AI model looks for signs of these conditions in eye scans. It supports screening only —
          an ophthalmologist always reviews the result and makes the final diagnosis.
        </p>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 250px), 1fr))",
            gap: "1.5rem",
            maxWidth: "1000px",
            margin: "0 auto",
          }}
        >
          <div
            style={{
              padding: "1.5rem",
              borderRadius: "12px",
              backgroundColor: "#f8f9fa",
              borderLeft: "4px solid #2c7da0",
              textAlign: "left",
              transition: "transform 0.3s ease",
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = "translateY(-5px)";
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = "translateY(0)";
            }}
          >
            <h3 style={{ color: "#2c7da0", marginBottom: "0.5rem" }}>Diabetic Retinopathy</h3>
            <p style={{ color: "#636e72", margin: 0 }}>Signs of retinal damage caused by diabetes</p>
          </div>
          <div
            style={{
              padding: "1.5rem",
              borderRadius: "12px",
              backgroundColor: "#f8f9fa",
              borderLeft: "4px solid #2c7da0",
              textAlign: "left",
              transition: "transform 0.3s ease",
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = "translateY(-5px)";
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = "translateY(0)";
            }}
          >
            <h3 style={{ color: "#2c7da0", marginBottom: "0.5rem" }}>Glaucoma</h3>
            <p style={{ color: "#636e72", margin: 0 }}>Signs of optic nerve damage</p>
          </div>
          <div
            style={{
              padding: "1.5rem",
              borderRadius: "12px",
              backgroundColor: "#f8f9fa",
              borderLeft: "4px solid #2c7da0",
              textAlign: "left",
              transition: "transform 0.3s ease",
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = "translateY(-5px)";
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = "translateY(0)";
            }}
          >
            <h3 style={{ color: "#2c7da0", marginBottom: "0.5rem" }}>Cataracts</h3>
            <p style={{ color: "#636e72", margin: 0 }}>Signs of clouding in the lens</p>
          </div>
          <div
            style={{
              padding: "1.5rem",
              borderRadius: "12px",
              backgroundColor: "#f8f9fa",
              borderLeft: "4px solid #2c7da0",
              textAlign: "left",
              transition: "transform 0.3s ease",
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = "translateY(-5px)";
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = "translateY(0)";
            }}
          >
            <h3 style={{ color: "#2c7da0", marginBottom: "0.5rem" }}>Macular Degeneration</h3>
            <p style={{ color: "#636e72", margin: 0 }}>Signs of age-related macular degeneration (AMD)</p>
          </div>
        </div>
      </div>

      {/* Why choose us */}
      <div
        className="highlights-section"
        style={{
          padding: "5rem 2rem",
          backgroundColor: "#f8f9fa",
          textAlign: "center",
        }}
      >
        <h2 style={{ fontSize: "2.5rem", marginBottom: "3rem", color: "#2d3436" }}>
          Why Choose DeepSight?
        </h2>
        <div
          className="highlights-grid"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))",
            gap: "2rem",
            maxWidth: "1200px",
            margin: "0 auto",
          }}
        >
          <div
            className="highlight-card"
            style={{
              padding: "2rem",
              borderRadius: "12px",
              boxShadow: "0 5px 15px rgba(0, 0, 0, 0.08)",
              backgroundColor: "white",
              transition: "transform 0.3s ease, box-shadow 0.3s ease",
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = "translateY(-5px)";
              e.currentTarget.style.boxShadow = "0 10px 25px rgba(0, 0, 0, 0.12)";
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = "translateY(0)";
              e.currentTarget.style.boxShadow = "0 5px 15px rgba(0, 0, 0, 0.08)";
            }}
          >
            <div className="highlight-icon" style={{ marginBottom: "1.5rem", color: "#2c7da0" }}>
              <FaClock size={32} />
            </div>
            <h3 style={{ marginBottom: "1rem", color: "#2d3436" }}>AI-Assisted Screening</h3>
            <p style={{ color: "#636e72" }}>AI gives a preliminary result from your eye scan, which is then reviewed by an ophthalmologist</p>
          </div>

          <div
            className="highlight-card"
            style={{
              padding: "2rem",
              borderRadius: "12px",
              boxShadow: "0 5px 15px rgba(0, 0, 0, 0.08)",
              backgroundColor: "white",
              transition: "transform 0.3s ease, box-shadow 0.3s ease",
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = "translateY(-5px)";
              e.currentTarget.style.boxShadow = "0 10px 25px rgba(0, 0, 0, 0.12)";
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = "translateY(0)";
              e.currentTarget.style.boxShadow = "0 5px 15px rgba(0, 0, 0, 0.08)";
            }}
          >
            <div className="highlight-icon" style={{ marginBottom: "1.5rem", color: "#2c7da0" }}>
              <FaUserMd size={32} />
            </div>
            <h3 style={{ marginBottom: "1rem", color: "#2d3436" }}>Expert Ophthalmologists</h3>
            <p style={{ color: "#636e72" }}>Final diagnosis reviewed and confirmed by qualified eye specialists</p>
          </div>

          <div
            className="highlight-card"
            style={{
              padding: "2rem",
              borderRadius: "12px",
              boxShadow: "0 5px 15px rgba(0, 0, 0, 0.08)",
              backgroundColor: "white",
              transition: "transform 0.3s ease, box-shadow 0.3s ease",
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = "translateY(-5px)";
              e.currentTarget.style.boxShadow = "0 10px 25px rgba(0, 0, 0, 0.12)";
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = "translateY(0)";
              e.currentTarget.style.boxShadow = "0 5px 15px rgba(0, 0, 0, 0.08)";
            }}
          >
            <div className="highlight-icon" style={{ marginBottom: "1.5rem", color: "#2c7da0" }}>
              <FaShieldAlt size={32} />
            </div>
            <h3 style={{ marginBottom: "1rem", color: "#2d3436" }}>Secure & Private</h3>
            <p style={{ color: "#636e72" }}>Your data is stored securely with access controls, so only you and authorised clinic staff can see your records</p>
          </div>
        </div>
      </div>

      {/* Pricing */}
      <div
        className="pricing-section"
        style={{
          padding: "5rem 2rem",
          backgroundColor: "white",
          textAlign: "center",
        }}
      >
        <h2 style={{ fontSize: "2.5rem", marginBottom: "3rem", color: "#2d3436" }}>
          Our Pricing
        </h2>
        <p style={{ fontSize: "1.1rem", marginBottom: "3rem", color: "#636e72", maxWidth: "800px", margin: "0 auto 3rem" }}>
          We offer transparent pricing for all our eye care services. All prices are in South African Rands (ZAR).
        </p>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))",
            gap: "2rem",
            maxWidth: "1200px",
            margin: "0 auto",
          }}
        >
          <div
            style={{
              padding: "2rem",
              borderRadius: "12px",
              boxShadow: "0 5px 15px rgba(0, 0, 0, 0.08)",
              backgroundColor: "#f8f9fa",
            }}
          >
            <h3 style={{ color: "#2c7da0", marginBottom: "1.5rem" }}>Consultations & Checkups</h3>
            <div style={{ textAlign: "left" }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.8rem", borderBottom: "1px solid #eee", paddingBottom: "0.5rem" }}>
                <span>Consultation</span>
                <span style={{ fontWeight: "bold" }}>R1,100</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.8rem", borderBottom: "1px solid #eee", paddingBottom: "0.5rem" }}>
                <span>Regular Eye Check Up</span>
                <span style={{ fontWeight: "bold" }}>R1,100 + R375</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.8rem", borderBottom: "1px solid #eee", paddingBottom: "0.5rem" }}>
                <span>Comprehensive Eye Exam</span>
                <span style={{ fontWeight: "bold" }}>R2,500</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.8rem", borderBottom: "1px solid #eee", paddingBottom: "0.5rem" }}>
                <span>Child Eye Exam</span>
                <span style={{ fontWeight: "bold" }}>R250</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.8rem", borderBottom: "1px solid #eee", paddingBottom: "0.5rem" }}>
                <span>Glaucoma Screening</span>
                <span style={{ fontWeight: "bold" }}>R3,750</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>Diabetic Retinopathy Screening</span>
                <span style={{ fontWeight: "bold" }}>R3,125</span>
              </div>
            </div>
          </div>

          <div
            style={{
              padding: "2rem",
              borderRadius: "12px",
              boxShadow: "0 5px 15px rgba(0, 0, 0, 0.08)",
              backgroundColor: "#f8f9fa",
            }}
          >
            <h3 style={{ color: "#2c7da0", marginBottom: "1.5rem" }}>Eye Procedures</h3>
            <div style={{ textAlign: "left" }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.8rem", borderBottom: "1px solid #eee", paddingBottom: "0.5rem" }}>
                <span>Cataract Surgery (per eye)</span>
                <span style={{ fontWeight: "bold" }}>R25,000+</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.8rem", borderBottom: "1px solid #eee", paddingBottom: "0.5rem" }}>
                <span>Glaucoma Surgery</span>
                <span style={{ fontWeight: "bold" }}>R35,000+</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.8rem", borderBottom: "1px solid #eee", paddingBottom: "0.5rem" }}>
                <span>Laser Treatment</span>
                <span style={{ fontWeight: "bold" }}>R15,000+</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.8rem", borderBottom: "1px solid #eee", paddingBottom: "0.5rem" }}>
                <span>Corneal Transplant</span>
                <span style={{ fontWeight: "bold" }}>R50,000+</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>Retinal Detachment Surgery</span>
                <span style={{ fontWeight: "bold" }}>R45,000+</span>
              </div>
            </div>
          </div>

          <div
            style={{
              padding: "2rem",
              borderRadius: "12px",
              boxShadow: "0 5px 15px rgba(0, 0, 0, 0.08)",
              backgroundColor: "#f8f9fa",
            }}
          >
            <h3 style={{ color: "#2c7da0", marginBottom: "1.5rem" }}>Specialized Services</h3>
            <div style={{ textAlign: "left" }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.8rem", borderBottom: "1px solid #eee", paddingBottom: "0.5rem" }}>
                <span>Optical Coherence Tomography (OCT)</span>
                <span style={{ fontWeight: "bold" }}>R3,125</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.8rem", borderBottom: "1px solid #eee", paddingBottom: "0.5rem" }}>
                <span>Visual Field Test</span>
                <span style={{ fontWeight: "bold" }}>R2,500</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.8rem", borderBottom: "1px solid #eee", paddingBottom: "0.5rem" }}>
                <span>Contact Lens Fitting</span>
                <span style={{ fontWeight: "bold" }}>R1,875</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span>Low Vision Assessment</span>
                <span style={{ fontWeight: "bold" }}>R2,500</span>
              </div>
            </div>
          </div>
        </div>

        <div
          style={{
            marginTop: "3rem",
            padding: "2rem",
            backgroundColor: "#e8f4fc",
            borderRadius: "12px",
            maxWidth: "800px",
            margin: "3rem auto 0",
          }}
        >
          <h4 style={{ color: "#2c7da0", marginBottom: "1rem" }}>Medical Aid & Payment Questions</h4>
          <p style={{ color: "#636e72", marginBottom: "1.5rem" }}>
            Prices are a guide and may vary with your needs. Contact us to check whether your medical aid covers a service
            or to discuss payment options.
          </p>
          <button
            style={{
              padding: "0.8rem 2rem",
              fontSize: "1rem",
              backgroundColor: "#2c7da0",
              color: "white",
              border: "none",
              borderRadius: "50px",
              cursor: "pointer",
              transition: "all 0.3s ease",
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.backgroundColor = "#1d5d7e";
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.backgroundColor = "#2c7da0";
            }}
            onClick={goToContact}
          >
            Inquire About Payment Options
          </button>
        </div>
      </div>

      {/* About */}
      <div
        className="about-section"
        style={{
          padding: "5rem 2rem",
          backgroundColor: "#f8f9fa",
        }}
      >
        <div
          className="about-content"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))",
            gap: "3rem",
            maxWidth: "1200px",
            margin: "0 auto",
            alignItems: "center",
          }}
        >
          <div className="about-text">
            <h2 style={{ fontSize: "2.5rem", marginBottom: "1.5rem", color: "#2d3436" }}>
              About DeepSight
            </h2>
            <p style={{ fontSize: "1.1rem", lineHeight: "1.6", marginBottom: "2rem", color: "#636e72" }}>
              DeepSight is a web-based platform designed to help ophthalmologists detect eye diseases early using Artificial Intelligence (AI). 
              When a patient needs an eye check, an ophthalmologist uploads their eye scan to DeepSight. The AI analyzes the image and gives 
              preliminary results. The ophthalmologist then reviews these results and provides the final diagnosis. Patients can view their 
              reports online.
            </p>
            <button
              className="secondary-button"
              onClick={goToAbout}
              style={{
                padding: "0.8rem 2rem",
                fontSize: "1rem",
                backgroundColor: "transparent",
                color: "#2c7da0",
                border: "2px solid #2c7da0",
                borderRadius: "50px",
                cursor: "pointer",
                transition: "all 0.3s ease",
              }}
              onMouseOver={(e) => {
                e.currentTarget.style.backgroundColor = "#2c7da0";
                e.currentTarget.style.color = "white";
              }}
              onMouseOut={(e) => {
                e.currentTarget.style.backgroundColor = "transparent";
                e.currentTarget.style.color = "#2c7da0";
              }}
            >
              Learn More About Us
            </button>
          </div>
          <div className="about-image" style={{ textAlign: "center" }}>
            <FaEye size={200} color="#2c7da0" style={{ opacity: 0.8, maxWidth: "100%" }} />
            <p style={{ marginTop: "1rem", color: "#8aaab8", fontStyle: "italic" }}>AI-assisted eye screening</p>
          </div>
        </div>
      </div>

      {/* Contact */}
      <div
        className="contact-section"
        style={{
          padding: "5rem 2rem",
          backgroundColor: "#f8f9fa",
          textAlign: "center",
        }}
      >
        <h2 style={{ fontSize: "2.5rem", marginBottom: "1rem", color: "#2d3436" }}>
          Ready to Transform Eye Care?
        </h2>
        <p style={{ fontSize: "1.1rem", marginBottom: "3rem", color: "#636e72" }}>
          Join DeepSight in revolutionizing eye disease detection
        </p>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))",
            gap: "2rem",
            maxWidth: "1000px",
            margin: "0 auto 3rem",
          }}
        >
          <div>
            <FaEnvelope size={24} color="#2c7da0" style={{ marginBottom: "0.5rem" }} />
            <h4 style={{ color: "#2d3436", margin: "0 0 0.3rem 0" }}>Email</h4>
            <a href={`mailto:${CLINIC_EMAIL}`} style={{ color: "#2c7da0", textDecoration: "none", overflowWrap: "anywhere" }}>{CLINIC_EMAIL}</a>
          </div>
          <div>
            <FaMapMarkerAlt size={24} color="#2c7da0" style={{ marginBottom: "0.5rem" }} />
            <h4 style={{ color: "#2d3436", margin: "0 0 0.3rem 0" }}>Address</h4>
            <p style={{ margin: 0, color: "#636e72" }}>Polokwane, Limpopo, South Africa</p>
          </div>
          <div>
            <FaClock size={24} color="#2c7da0" style={{ marginBottom: "0.5rem" }} />
            <h4 style={{ color: "#2d3436", margin: "0 0 0.3rem 0" }}>Clinic Hours</h4>
            <p style={{ margin: 0, color: "#636e72" }}>{CLINIC_HOURS_TEXT}</p>
          </div>
        </div>

        <div style={{ display: "flex", gap: "1rem", justifyContent: "center", flexWrap: "wrap" }}>
          <button
            onClick={goToPatientSignIn}
            style={{
              padding: "1rem 2rem",
              fontSize: "1rem",
              backgroundColor: "#2c7da0",
              color: "white",
              border: "none",
              borderRadius: "50px",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
              transition: "all 0.3s ease",
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.backgroundColor = "#1d5d7e";
              e.currentTarget.style.transform = "translateY(-2px)";
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.backgroundColor = "#2c7da0";
              e.currentTarget.style.transform = "translateY(0)";
            }}
          >
            <FaCalendarAlt /> Book Appointment
          </button>
          
          <button
            onClick={goToContact}
            style={{
              padding: "1rem 2rem",
              fontSize: "1rem",
              backgroundColor: "transparent",
              color: "#2c7da0",
              border: "2px solid #2c7da0",
              borderRadius: "50px",
              cursor: "pointer",
              transition: "all 0.3s ease",
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.backgroundColor = "#2c7da0";
              e.currentTarget.style.color = "white";
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.backgroundColor = "transparent";
              e.currentTarget.style.color = "#2c7da0";
            }}
          >
            Contact us
          </button>
        </div>

        <div style={{ marginTop: "2rem" }}>
          <button
            onClick={goToSelectRole}
            style={{
              padding: "1rem 2rem",
              fontSize: "1rem",
              backgroundColor: "#2c7da0",
              color: "white",
              border: "none",
              borderRadius: "50px",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "0.5rem",
              transition: "all 0.3s ease",
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.backgroundColor = "#1d5d7e";
              e.currentTarget.style.transform = "translateY(-2px)";
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.backgroundColor = "#2c7da0";
              e.currentTarget.style.transform = "translateY(0)";
            }}
          >
            <FaEye /> Get Started
          </button>
        </div>
        <div style={{
          marginTop: "2rem",
          padding: "1rem",
          backgroundColor: "#e8f4f8",
          borderRadius: "12px",
          border: "1px solid #c5dfe8",
          textAlign: "center",
          color: "#1d5d7e",
          fontSize: "0.85rem",
          lineHeight: "1.6"
        }}>
          <strong>Academic Project Notice</strong>
          <p style={{ margin: "0.4rem 0 0" }}>
            DeepSight is an academic prototype developed for
            educational and demonstration purposes. It is not
            an operational healthcare facility or a clinically
            validated diagnostic system. Please use
            demonstration data only.
          </p>
        </div>
      </div>
    </div>
  );
}
