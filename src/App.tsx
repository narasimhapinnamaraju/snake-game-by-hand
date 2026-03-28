import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Trophy, Play, RotateCcw, Camera, Loader2, AlertCircle } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

declare global {
  interface Window {
    Hands: any;
    Camera: any;
  }
}

const TILE_COUNT = 20;
const GRID_SIZE = 20;
const SPEEDS = {
  easy: 5,
  medium: 8,
  hard: 12
};
type Difficulty = keyof typeof SPEEDS;

type Point = { x: number; y: number };

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  
  const [score, setScore] = useState(0);
  const [highScore, setHighScore] = useState(0);
  const [gameOver, setGameOver] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');
  
  const [isCameraReady, setIsCameraReady] = useState(false);
  const [isModelLoading, setIsModelLoading] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [fingerPos, setFingerPos] = useState<Point | null>(null);

  const snake = useRef<Point[]>([{ x: 10, y: 10 }]);
  const food = useRef<Point>({ x: 15, y: 15 });
  const direction = useRef<Point>({ x: 0, y: 0 });
  const moveQueue = useRef<Point[]>([]);
  const speed = useRef(8);
  const lastRenderTime = useRef(0);
  const requestRef = useRef<number | null>(null);
  
  const handsRef = useRef<any>(null);
  const cameraRef = useRef<any>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const fingerAnchor = useRef<Point | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem('snakeHighScore');
    if (saved) setHighScore(parseInt(saved, 10));
    
    return () => {
      if (cameraRef.current) cameraRef.current.stop();
      if (handsRef.current) handsRef.current.close();
    };
  }, []);

  const queueMove = useCallback((newDir: Point) => {
    const lastDir =
      moveQueue.current.length > 0
        ? moveQueue.current[moveQueue.current.length - 1]
        : direction.current;

    // Prevent 180 degree turns
    if (lastDir.x !== 0 && newDir.x === -lastDir.x) return;
    if (lastDir.y !== 0 && newDir.y === -lastDir.y) return;
    
    // Prevent duplicate moves
    if (lastDir.x === newDir.x && lastDir.y === newDir.y) return;

    if (moveQueue.current.length < 2) {
      moveQueue.current.push(newDir);
    }
  }, []);

  const initCameraAndTracking = useCallback(async () => {
    if (!videoRef.current) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: 640, height: 480 }
      });
      videoRef.current.srcObject = stream;
      videoRef.current.onloadedmetadata = () => {
        videoRef.current?.play();
        setIsCameraReady(true);
      };
    } catch (err) {
      console.error("Camera error:", err);
      setCameraError("Could not access camera. Please check permissions.");
      setIsModelLoading(false);
      return;
    }

    const hands = new window.Hands({
      locateFile: (file: string) => {
        return `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1646424915/${file}`;
      }
    });

    hands.setOptions({
      maxNumHands: 1,
      modelComplexity: 0,
      minDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5
    });

    hands.onResults((results: any) => {
      setIsModelLoading(false);

      if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
        const indexTip = results.multiHandLandmarks[0][8];
        
        // Mirror X so it matches the mirrored video feed
        const mirroredX = 1 - indexTip.x;
        const currentPos = { x: mirroredX, y: indexTip.y };
        setFingerPos(currentPos);

        if (!fingerAnchor.current) {
          fingerAnchor.current = currentPos;
          return;
        }

        const dx = currentPos.x - fingerAnchor.current.x;
        const dy = currentPos.y - fingerAnchor.current.y;
        const swipeThreshold = 0.06; // 6% of screen distance to trigger a turn

        if (Math.abs(dx) > swipeThreshold || Math.abs(dy) > swipeThreshold) {
          if (Math.abs(dx) > Math.abs(dy)) {
            if (dx > 0) queueMove({ x: 1, y: 0 }); // Right
            else queueMove({ x: -1, y: 0 }); // Left
          } else {
            if (dy < 0) queueMove({ x: 0, y: -1 }); // Up
            else queueMove({ x: 0, y: 1 }); // Down
          }
          // Reset anchor to current position after a move is registered
          fingerAnchor.current = currentPos;
        }
      } else {
        setFingerPos(null);
        fingerAnchor.current = null;
      }
    });

    handsRef.current = hands;

    let isProcessing = false;
    let animationFrameId: number;
    
    const processFrame = async () => {
      if (videoRef.current && videoRef.current.readyState >= 2 && !isProcessing) {
        isProcessing = true;
        try {
          await hands.send({ image: videoRef.current });
        } catch (e) {
          console.error("Hand tracking error:", e);
        }
        isProcessing = false;
      }
      animationFrameId = requestAnimationFrame(processFrame);
    };
    processFrame();

    cameraRef.current = {
      stop: () => {
        cancelAnimationFrame(animationFrameId);
        const stream = videoRef.current?.srcObject as MediaStream;
        stream?.getTracks().forEach(t => t.stop());
      }
    };
  }, [queueMove]);

  const startCamera = () => {
    setCameraError(null);
    setIsModelLoading(true);
    
    let attempts = 0;
    const checkMediaPipe = setInterval(() => {
      attempts++;
      if (window.Hands) {
        clearInterval(checkMediaPipe);
        initCameraAndTracking();
      } else if (attempts > 50) {
        clearInterval(checkMediaPipe);
        setCameraError("Failed to load AI models. Please check your internet connection and refresh.");
        setIsModelLoading(false);
      }
    }, 100);
  };

  const spawnFood = useCallback(() => {
    let newFood: Point;
    while (true) {
      newFood = {
        x: Math.floor(Math.random() * TILE_COUNT),
        y: Math.floor(Math.random() * TILE_COUNT),
      };
      const onSnake = snake.current.some(
        (segment) => segment.x === newFood.x && segment.y === newFood.y
      );
      if (!onSnake) break;
    }
    food.current = newFood;
  }, []);

  const handleGameOver = useCallback(() => {
    setGameOver(true);
    setIsPlaying(false);
    if (requestRef.current) cancelAnimationFrame(requestRef.current);
    if (score > highScore) {
      setHighScore(score);
      localStorage.setItem('snakeHighScore', score.toString());
    }
  }, [score, highScore]);

  const update = useCallback(() => {
    if (moveQueue.current.length > 0) {
      direction.current = moveQueue.current.shift()!;
    }

    if (direction.current.x === 0 && direction.current.y === 0) return;

    const head = { ...snake.current[0] };
    head.x += direction.current.x;
    head.y += direction.current.y;

    // Wall collision
    if (
      head.x < 0 ||
      head.x >= TILE_COUNT ||
      head.y < 0 ||
      head.y >= TILE_COUNT
    ) {
      handleGameOver();
      return;
    }

    // Self collision
    for (let i = 0; i < snake.current.length; i++) {
      if (snake.current[i].x === head.x && snake.current[i].y === head.y) {
        handleGameOver();
        return;
      }
    }

    snake.current.unshift(head);

    // Food collision
    if (head.x === food.current.x && head.y === food.current.y) {
      setScore((s) => s + 10);
      speed.current += 0.2;
      spawnFood();
    } else {
      snake.current.pop();
    }
  }, [handleGameOver, spawnFood]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Clear (transparent so video shows through)
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw Grid
    ctx.strokeStyle = 'rgba(39, 39, 42, 0.5)'; // zinc-800 with opacity
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= TILE_COUNT; i++) {
      ctx.beginPath();
      ctx.moveTo(i * GRID_SIZE, 0);
      ctx.lineTo(i * GRID_SIZE, canvas.height);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i * GRID_SIZE);
      ctx.lineTo(canvas.width, i * GRID_SIZE);
      ctx.stroke();
    }

    // Draw Food
    ctx.fillStyle = '#ef4444'; // red-500
    ctx.shadowColor = '#ef4444';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(
      food.current.x * GRID_SIZE + GRID_SIZE / 2,
      food.current.y * GRID_SIZE + GRID_SIZE / 2,
      GRID_SIZE / 2 - 2,
      0,
      2 * Math.PI
    );
    ctx.fill();
    ctx.shadowBlur = 0; // reset

    // Draw Snake
    snake.current.forEach((segment, index) => {
      if (index === 0) {
        ctx.fillStyle = '#10b981'; // emerald-500 head
      } else {
        ctx.fillStyle = '#34d399'; // emerald-400 body
      }
      
      ctx.fillRect(
        segment.x * GRID_SIZE + 1,
        segment.y * GRID_SIZE + 1,
        GRID_SIZE - 2,
        GRID_SIZE - 2
      );
    });
  }, []);

  const loop = useCallback(
    (time: number) => {
      if (!isPlaying) return;
      requestRef.current = requestAnimationFrame(loop);

      const secondsSinceLastRender = (time - lastRenderTime.current) / 1000;
      if (secondsSinceLastRender < 1 / speed.current) return;

      lastRenderTime.current = time;
      update();
      draw();
    },
    [isPlaying, update, draw]
  );

  useEffect(() => {
    if (isPlaying) {
      requestRef.current = requestAnimationFrame(loop);
    }
    return () => {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    };
  }, [isPlaying, loop]);

  // Initial draw
  useEffect(() => {
    draw();
  }, [draw]);

  const startGame = () => {
    snake.current = [{ x: 10, y: 10 }];
    direction.current = { x: 0, y: -1 }; // Start moving up
    moveQueue.current = [];
    setScore(0);
    speed.current = SPEEDS[difficulty];
    setGameOver(false);
    setIsPlaying(true);
    spawnFood();
    lastRenderTime.current = performance.now();
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isPlaying) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
      }
      switch (e.key) {
        case 'ArrowUp':
        case 'w':
        case 'W':
          queueMove({ x: 0, y: -1 });
          break;
        case 'ArrowDown':
        case 's':
        case 'S':
          queueMove({ x: 0, y: 1 });
          break;
        case 'ArrowLeft':
        case 'a':
        case 'A':
          queueMove({ x: -1, y: 0 });
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          queueMove({ x: 1, y: 0 });
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown, { passive: false });
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPlaying, queueMove]);

  useEffect(() => {
    const preventScroll = (e: TouchEvent) => {
      if (isPlaying && !gameOver) {
        e.preventDefault();
      }
    };
    document.addEventListener('touchmove', preventScroll, { passive: false });
    return () => document.removeEventListener('touchmove', preventScroll);
  }, [isPlaying, gameOver]);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStart.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStart.current || !isPlaying) return;

    const touchEndX = e.touches[0].clientX;
    const touchEndY = e.touches[0].clientY;

    const dx = touchEndX - touchStart.current.x;
    const dy = touchEndY - touchStart.current.y;

    if (Math.abs(dx) > 30 || Math.abs(dy) > 30) {
      if (Math.abs(dx) > Math.abs(dy)) {
        if (dx > 0) queueMove({ x: 1, y: 0 });
        else queueMove({ x: -1, y: 0 });
      } else {
        if (dy > 0) queueMove({ x: 0, y: 1 });
        else queueMove({ x: 0, y: -1 });
      }
      touchStart.current = null;
    }
  };

  return (
    <div 
      className="min-h-screen bg-zinc-950 text-zinc-50 flex flex-col items-center justify-center p-4 font-sans touch-none"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
    >
      <div className="w-full max-w-md mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-emerald-400">Snake</h1>
          <p className="text-zinc-400 text-sm">Swipe or use camera</p>
        </div>
        <div className="flex gap-4 text-right">
          <div className="bg-zinc-900 px-4 py-2 rounded-lg border border-zinc-800">
            <p className="text-xs text-zinc-500 uppercase font-bold tracking-wider">Score</p>
            <p className="text-xl font-mono font-bold">{score}</p>
          </div>
          <div className="bg-zinc-900 px-4 py-2 rounded-lg border border-zinc-800">
            <p className="text-xs text-zinc-500 uppercase font-bold tracking-wider flex items-center gap-1">
              <Trophy className="w-3 h-3 text-yellow-500" /> Best
            </p>
            <p className="text-xl font-mono font-bold text-yellow-500">{highScore}</p>
          </div>
        </div>
      </div>

      <div className="relative w-full max-w-md aspect-square bg-zinc-900 rounded-xl shadow-2xl overflow-hidden border border-zinc-800">
        {/* Camera Feed Background */}
        <video
          ref={videoRef}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-1000 ${isCameraReady ? 'opacity-30' : 'opacity-0'}`}
          style={{ transform: 'scaleX(-1)' }}
          playsInline
          muted
          autoPlay
        />

        <canvas
          ref={canvasRef}
          width={TILE_COUNT * GRID_SIZE}
          height={TILE_COUNT * GRID_SIZE}
          className="absolute inset-0 w-full h-full z-10 block"
        />

        {/* Finger Indicator */}
        {fingerPos && isCameraReady && (
          <div
            className="absolute z-20 w-6 h-6 bg-emerald-500 rounded-full shadow-[0_0_20px_rgba(16,185,129,1)] pointer-events-none transition-all duration-75 ease-out border-2 border-white"
            style={{
              left: `${fingerPos.x * 100}%`,
              top: `${fingerPos.y * 100}%`,
              transform: 'translate(-50%, -50%)'
            }}
          />
        )}

        <AnimatePresence>
          {!isPlaying && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 z-30 bg-black/60 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center"
            >
              {gameOver ? (
                <>
                  <motion.h2 
                    initial={{ scale: 0.8, y: 20 }}
                    animate={{ scale: 1, y: 0 }}
                    className="text-4xl font-bold text-white mb-2"
                  >
                    Game Over
                  </motion.h2>
                  <motion.p 
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ delay: 0.1 }}
                    className="text-zinc-300 mb-6"
                  >
                    You scored <span className="text-emerald-400 font-bold text-xl">{score}</span> points!
                  </motion.p>

                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ delay: 0.15 }}
                    className="flex gap-2 mb-6"
                  >
                    {(['easy', 'medium', 'hard'] as Difficulty[]).map((level) => (
                      <button
                        key={level}
                        onClick={() => setDifficulty(level)}
                        className={`px-4 py-2 rounded-full text-sm font-bold uppercase tracking-wider transition-colors ${
                          difficulty === level
                            ? 'bg-emerald-500 text-zinc-950'
                            : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200'
                        }`}
                      >
                        {level}
                      </button>
                    ))}
                  </motion.div>

                  <motion.button
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.2 }}
                    onClick={startGame}
                    className="flex items-center gap-2 bg-emerald-500 hover:bg-emerald-400 text-zinc-950 px-6 py-3 rounded-full font-bold transition-colors active:scale-95"
                  >
                    <RotateCcw className="w-5 h-5" />
                    Play Again
                  </motion.button>
                </>
              ) : (
                <>
                  <motion.div
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="flex gap-2 mb-8"
                  >
                    {(['easy', 'medium', 'hard'] as Difficulty[]).map((level) => (
                      <button
                        key={level}
                        onClick={() => setDifficulty(level)}
                        className={`px-4 py-2 rounded-full text-sm font-bold uppercase tracking-wider transition-colors ${
                          difficulty === level
                            ? 'bg-emerald-500 text-zinc-950'
                            : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200'
                        }`}
                      >
                        {level}
                      </button>
                    ))}
                  </motion.div>

                  <motion.button
                    initial={{ scale: 0.9, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.95 }}
                    onClick={startGame}
                    className="flex items-center gap-2 bg-emerald-500 hover:bg-emerald-400 text-zinc-950 px-8 py-4 rounded-full font-bold text-lg transition-colors shadow-lg shadow-emerald-500/20"
                  >
                    <Play className="w-6 h-6" />
                    Start Game
                  </motion.button>

                  {!isCameraReady ? (
                    <div className="flex flex-col items-center mt-6">
                      <motion.button
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ delay: 0.2 }}
                        onClick={startCamera}
                        disabled={isModelLoading}
                        className="flex items-center gap-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-6 py-3 rounded-full font-medium transition-colors disabled:opacity-50"
                      >
                        {isModelLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Camera className="w-5 h-5" />}
                        {isModelLoading ? 'Loading AI...' : 'Enable Hand Tracking'}
                      </motion.button>
                      
                      {cameraError && (
                        <motion.div 
                          initial={{ opacity: 0, y: -10 }}
                          animate={{ opacity: 1, y: 0 }}
                          className="mt-4 flex items-start gap-2 text-red-400 text-sm bg-red-400/10 px-4 py-3 rounded-lg border border-red-400/20 max-w-[250px] text-left"
                        >
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <p>{cameraError}</p>
                        </motion.div>
                      )}
                    </div>
                  ) : (
                    <motion.div 
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="mt-6 flex items-center gap-2 text-emerald-400 text-sm font-medium bg-zinc-900/80 px-4 py-2 rounded-full border border-emerald-500/30"
                    >
                      <div className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
                      Camera Active
                    </motion.div>
                  )}
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      
      <p className="mt-8 text-zinc-500 text-sm max-w-md text-center">
        {isCameraReady 
          ? "Swipe your finger in the air to steer the snake."
          : "Swipe anywhere on the screen, or enable the camera to steer with your finger."}
      </p>
    </div>
  );
}
