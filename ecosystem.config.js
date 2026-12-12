module.exports = {
  apps : [{
    name: "HACKER 47-bot",
    script: "./index.js",
    watch: false,
    autorestart: true,
    max_memory_restart: '1G',
    node_args: '--max-old-space-size=1024',
    env: {
      NODE_ENV: "production",
    }
  }]
};
