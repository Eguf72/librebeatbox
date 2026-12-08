import React, { useState } from 'react';
import './Seekbar.css';

function SeekBar({ position, duration, onSeek }) {
  const [isDragging, setIsDragging] = useState(false);
  
  // Calculate position percentage
  const progress = duration > 0 ? (position / duration) * 100 : 0;

  function handleStart() {
    setIsDragging(true);
  }

  function handleEnd() {
    if (isDragging && onSeek) {
      const slider = document.querySelector('.seek-slider');
      if (slider) {
        const rect = slider.getBoundingClientRect();
        const x = rect.left + (rect.width * progress / 100);
        const value = Math.round((x - rect.left) / (rect.width / 100) * duration / 1000 * 1000); // Convert to seconds
        
        onSeek(value / 1000);
      }
      setIsDragging(false);
    }
  }

  function handleDrag(e) {
    if (!isDragging) return;
    
    const slider = document.querySelector('.seek-slider');
    if (slider && onSeek) {
      const rect = slider.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.right - rect.left, e.clientX - rect.left));
      
      const position = (x / rect.width) * duration;
      onSeek(position);
    }
  }

  return (
    <div className="seek-container">
      <input 
        type="range" 
        min="0" 
        max={duration} 
        value={position} 
        onChange={(e) => onSeek(parseFloat(e.target.value))}
        onMouseDown={handleStart}
        onMouseUp={handleEnd}
        onTouchStart={handleStart}
        onTouchMove={handleDrag}
        onTouchEnd={handleEnd}
        className={`seek-slider ${isDragging ? 'dragging' : ''}`}
      />
      
      <div className="seek-bar">
        <div 
          className="seek-progress" 
          style={{ width: `${progress}%` }}
        ></div>
      </div>
    </div>
  );
}

export default SeekBar;