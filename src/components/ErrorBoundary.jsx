import { Component } from "react";

/** shows a message instead of a blank page if a screen crashes */
export default class ErrorBoundary extends Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { console.error("screen crashed:", err, info?.componentStack); }
  componentDidUpdate(prev) { if (prev.resetKey !== this.props.resetKey && this.state.err) this.setState({ err: null }); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="card" style={{ margin: 16 }}>
        <h4 style={{ marginTop: 0 }}>หน้านี้แสดงผลไม่สำเร็จ</h4>
        <p className="muted small">เกิดข้อผิดพลาด: {String(this.state.err?.message || this.state.err)}</p>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn-secondary" onClick={() => this.setState({ err: null })}>ลองอีกครั้ง</button>
          <button className="btn-primary" onClick={() => window.location.reload()}>โหลดหน้าใหม่</button>
        </div>
      </div>
    );
  }
}
