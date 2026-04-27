const { spawn, exec } = require('child_process');
const path = require('path');

console.log('🚀 Starting AquaFlow Backend Server...');

// Function to check if port is in use
function checkPort(port) {
  return new Promise((resolve) => {
    exec(`netstat -ano | findstr :${port}`, (error, stdout) => {
      if (stdout && stdout.includes('LISTENING')) {
        const lines = stdout.split('\n');
        for (const line of lines) {
          if (line.includes(`:${port}`) && line.includes('LISTENING')) {
            const parts = line.trim().split(/\s+/);
            const pid = parts[parts.length - 1];
            resolve(pid);
            return;
          }
        }
      }
      resolve(null);
    });
  });
}

// Function to kill process by PID
function killProcess(pid) {
  return new Promise((resolve) => {
    exec(`taskkill /F /PID ${pid}`, (error, stdout, stderr) => {
      if (stderr.includes('SUCCESS')) {
        console.log(`✅ Killed process ${pid} using port ${PORT}`);
      } else {
        console.log(`⚠️ Could not kill process ${pid}: ${stderr}`);
      }
      resolve();
    });
  });
}

// Main startup function
async function startServer() {
  const PORT = 3001;
  
  try {
    // Check if port is in use
    const pid = await checkPort(PORT);
    
    if (pid) {
      console.log(`⚠️ Port ${PORT} is in use by process ${pid}, killing it...`);
      await killProcess(pid);
      // Wait a moment for the port to be released
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    
    // Start the server
    console.log(`🌊 Starting server on port ${PORT}...`);
    
    const serverProcess = spawn('node', ['src/simple-server.js'], {
      cwd: __dirname,
      stdio: 'inherit',
      shell: false  // Changed to false for security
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
    process.stdin.resume();
    
    console.log('✅ Server process started successfully');

  } catch (error) {
    console.error('❌ Startup error:', error);
    process.exit(1);
  }
}

startServer();
