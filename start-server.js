const { spawn } = require('child_process');
const path = require('path');

console.log('🚀 Starting AquaFlow Backend Server...');

// Start the server with proper error handling
const serverProcess = spawn('node', ['src/simple-server.js'], {
  cwd: __dirname,
  stdio: 'inherit',
  shell: true
});

// Handle process events
serverProcess.on('error', (error) => {
  console.error('❌ Failed to start server:', error.message);
  process.exit(1);
});

serverProcess.on('close', (code) => {
  if (code !== 0) {
    console.error(`❌ Server exited with code: ${code}`);
    process.exit(code);
  } else {
    console.log('📊 Server stopped gracefully');
  }
});

// Handle graceful shutdown
process.on('SIGINT', () => {
  console.log('\n🛑 Received SIGINT, shutting down gracefully...');
  serverProcess.kill('SIGINT');
});

process.on('SIGTERM', () => {
  console.log('\n🛑 Received SIGTERM, shutting down gracefully...');
  serverProcess.kill('SIGTERM');
});

// Keep the process alive
console.log('✅ Server process started successfully');
