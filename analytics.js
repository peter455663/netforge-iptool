/**
 * Vercel Web Analytics initialization for NETFORGE
 * This script initializes Vercel Analytics tracking for the application.
 */

// Initialize the analytics queue
(function() {
  'use strict';
  
  // Set up the analytics queue if not already present
  window.va = window.va || function () { 
    (window.vaq = window.vaq || []).push(arguments); 
  };
  
  // For vanilla JavaScript projects, we need to dynamically load and inject the analytics
  // This follows the Vercel Analytics documentation for vanilla JS integration
  
  // Check if we're in a browser environment
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    // The inject function will be called after the module loads
    import('/node_modules/@vercel/analytics/dist/index.mjs')
      .then(function(module) {
        if (module && module.inject) {
          module.inject();
          console.log('[NETFORGE] Vercel Analytics initialized');
        }
      })
      .catch(function(error) {
        console.warn('[NETFORGE] Analytics initialization failed:', error);
      });
  }
})();
