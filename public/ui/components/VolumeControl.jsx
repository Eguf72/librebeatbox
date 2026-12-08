import React, { useState } from 'react';
import './VolumeControl.css';

function VolumeControl({ value, onChange }) {
  const [isDragging, setIsDragging] = useState(false);

  function handleStart() {
    setIsDragging(true);
  }

  function handleEnd() {
    if (isDragging) {
      setIsDragging(false);
      sendVolumeChange(value);
    }
  }

  function handleChange(e) {
    let newVolume = parseInt(e.target.value);
    
    // Handle both mouse and touch input
    if (!isDragging) {
      handleStart();
    }
    
    if (isNaN(newVolume)) {
      newVolume = value;
    }
    
    onChange(Math.max(0, Math.min(100, newVolume)));
  }

  function sendVolumeChange(newVolume) {
    const socket = new WebSocket('ws://' + window.location.hostname + ':3000');
    socket.send(JSON.stringify({ type: 'volume', payload: { level: newVolume } }));
  }

  return (
    <div className="volume-control">
      <div className="volume-slider-container">
        <input 
          type="range" 
          min="0" 
          max="100" 
          value={value} 
          onChange={handleChange}
          onMouseUp={handleEnd}
          onTouchEnd={handleEnd}
          onTouchMove={handleStart}
          className={`volume-slider ${isDragging ? 'dragging' : ''}`}
        />
      </div>
      
      <div className="volume-bar">
        <div 
          className="volume-level" 
          style={{ width: `${value}%` }}
        ></div>
      </div>
    </div>
  );
}

export default VolumeControl;