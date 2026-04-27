import * as d3 from "d3";

const CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID || "cf3efe6444f04ec6b3fa61d142b470f6";
const REDIRECT_URI = "https://192.168.0.24:5173/callback";
const SCOPES = "user-read-private user-read-email user-top-read user-read-playback-state";

let TIME_RANGE: string = "long_term"; // Made dynamic
const LIMIT: string = "50";
const ARTIST_PROFILE_ID: string = "7LwsFYi5ugJCKFsXmMVyua";

// Global state variables
let currentView: string = 'genres';
let selectedGenre: any = null;
let globalSimulation: any = null;
let globalSvg: any = null;
let globalG: any = null;
let globalZoom: any = null;
let storedGenreCoordinates: { [genre: string]: { x: number; y: number } } = {};
let globalXScale: any = null;
let globalYScale: any = null;
let globalEnrichedTopArtists: any[] = [];
let globalTopTracks: any = { items: [] };
let globalMergedGenreDatabase: any[] = [];
let globalProfile: any = null;

// Add this function to clear auth data when needed
function clearAuthData() {
  localStorage.removeItem("access_token");
  localStorage.removeItem("refresh_token");
  localStorage.removeItem("token_expiry");
  localStorage.removeItem("pkce_verifier");
}

// --- Entry point ---

const urlParams = new URLSearchParams(window.location.search);
const code = urlParams.get("code");

// Check if we're on the profile page and handle authentication differently
const isProfilePage = window.location.pathname.includes('profile.html') || window.location.pathname.endsWith('/profile');

if (isProfilePage) {
  console.log("Profile page detected, checking authentication...");
  
  // Check if we have a valid token first
  const storedToken = localStorage.getItem('access_token');
  if (storedToken) {
    console.log("Found stored token, using it for profile page");
    // Don't clear auth data on profile page, just load the app
    loadApp(storedToken);
  } else {
    console.log("No token found on profile page, redirecting to main page for auth");
    window.location.href = 'index.html';
  }
} else {
  // Main page authentication logic
  // Clear any existing auth data to ensure fresh start
  if (code) {
    console.log("Authorization code detected, clearing old auth data...");
    localStorage.removeItem("access_token");
    localStorage.removeItem("refresh_token");
    localStorage.removeItem("token_expiry");
    // Don't remove pkce_verifier yet as we need it for token exchange
  }

  if (code) {
    // Returning from Spotify auth - exchange code for token, clean up URL
    const accessToken = await getAccessToken(code);
    window.history.replaceState({}, document.title, "/");
    await loadApp(accessToken);
  } else {
    try {
      const accessToken = await getValidToken();
      await loadApp(accessToken);
    } catch {
      await redirectToAuthCodeFlow();
    }
  }
}

// --- Global Visualization Functions ---

// Function to get artists for a specific genre
function getArtistsForGenre(genreName: string, enrichedArtists: any[]) {
  return enrichedArtists.filter(artist => 
    artist.genres && artist.genres.includes(genreName)
  ).slice(0, 20); // Limit to top 20 artists
}

// Function to get songs for a specific genre
function getSongsForGenre(genreName: string, enrichedArtists: any[], topTracks: any) {
  const genreArtists = getArtistsForGenre(genreName, enrichedArtists);
  const genreArtistIds = new Set(genreArtists.map(a => a.id));
  
  return topTracks.items.filter((track: any) =>
    track.artists && track.artists.some((artist: any) => genreArtistIds.has(artist.id))
  ).slice(0, 20); // Limit to top 20 songs
}

// Function to create drill-down data
function createDrillDownData(genreName: string, type: 'artists' | 'songs') {
  if (type === 'artists') {
    const artists = getArtistsForGenre(genreName, globalEnrichedTopArtists);
    return artists.map((artist, index) => ({
      ...artist,
      genre: artist.name,
      score: 1 - (index * 0.05), // Decreasing score based on ranking
      coordinates: {
        x: Math.random() * 1000 - 500, // Random initial positions
        y: Math.random() * 1000 - 500
      }
    }));
  } else {
    const songs = getSongsForGenre(genreName, globalEnrichedTopArtists, globalTopTracks);
    return songs.map((song, index) => ({
      ...song,
      genre: song.name,
      score: 1 - (index * 0.05),
      coordinates: {
        x: Math.random() * 1000 - 500,
        y: Math.random() * 1000 - 500
      }
    }));
  }
}

// Function to switch views
function switchToDrillDown(genreName: string, type: 'artists' | 'songs') {
  selectedGenre = genreName;
  currentView = type;
  
  // Show back button
  document.getElementById('backButton')?.classList.remove('hidden');
  
  // Update filter text
  document.getElementById('filterText')!.textContent = type === 'artists' ? 'Songs' : 'Artists';
  
  // Get drill-down data
  const drillDownData = createDrillDownData(genreName, type);
  
  // Update visualization with new data
  updateVisualization(drillDownData);
}

// Function to return to genre view
function backToGenres() {
  currentView = 'genres';
  selectedGenre = null;
  
  // Hide back button
  document.getElementById('backButton')?.classList.add('hidden');
  
  // Reset filter text
  document.getElementById('filterText')!.textContent = 'Artists';
  
  // Update visualization with original genre data
  updateVisualization(globalMergedGenreDatabase);
}

// Function to update visualization with new data
function updateVisualization(data: any[]) {
  if (!globalG || !globalSimulation) return;
  
  // Remove existing elements
  globalG.selectAll("*").remove();
  
  // Create new positions for simulation using global scales if available
  const newPositions = data.map(d => ({
    ...d,
    originalX: d.originalX || (globalXScale ? globalXScale(parseInt(d.coordinates?.x || 0)) : (window.innerWidth * 0.5)),
    originalY: d.originalY || (globalYScale ? globalYScale(parseInt(d.coordinates?.y || 0)) : (window.innerHeight * 0.5))
  }));
  
  // Update simulation data
  globalSimulation.nodes(newPositions);
  
  // Create new circles and labels
  createVisualizationElements(newPositions);
  
  // Restart simulation
  globalSimulation.alpha(0.3).restart();
}

// Function to create visualization elements
function createVisualizationElements(positions: any[]) {
  if (!globalG || !globalSimulation) return;
  
  // Create circles
  const newCircles = globalG
    .selectAll("circle")
    .data(positions)
    .enter()
    .append("circle")
    .attr("data-genre", (d) => d.genre.replace(/[^a-zA-Z0-9]/g, ''))
    .attr("cx", (d) => d.originalX)
    .attr("cy", (d) => d.originalY)
    .attr("r", (d) => (d.score * 50 + 2) * 0.7) // Slightly smaller for drill-down
    .attr("fill", "#FFFFFF")
    .attr("stroke", "#FFFFFF")
    .attr("stroke-width", 2)
    .attr("opacity", 0.8)
    .on("mouseover", function (event, d) {
      console.log("Bubble hover:", d.genre);
      d3.select(this).attr("fill", "#F59E0B");

      // Highlight the corresponding text
      const genreId = d.genre.replace(/[^a-zA-Z0-9]/g, '');
      const textSelector = `text[data-genre="${genreId}"]`;
      console.log("Looking for text with selector:", textSelector);
      
      const correspondingText = d3.select(textSelector);
      console.log("Found text:", !correspondingText.empty());
      
      if (!correspondingText.empty()) {
        correspondingText.attr("fill", "#F59E0B");
      }

      // Get and play audio preview
      (async () => {
        const previewUrl = await getPreviewUrl(d);
        if (previewUrl) {
          playAudioPreview(previewUrl);
          addAudioVisualFeedback(this);
        }

        d3.select("#tooltip")
          .style("opacity", 1)
          .html(
            `<strong>${d.genre}</strong><br/>
             ${currentView === 'artists' ? 'Followers: ' + (d.followers || 'N/A') : 'Popularity: ' + (d.popularity || 'N/A')}<br/>
             ${currentView === 'artists' ? 'Artist' : currentView === 'songs' ? 'Song' : 'Genre'}${previewUrl ? '<br/><small>🔊 Playing preview...</small>' : '<br/><small>🔇 Preview unavailable</small>'}`,
          );
      })();
    })
    .on("mousemove", function (event) {
      d3.select("#tooltip")
        .style("left", event.pageX + 15 + "px")
        .style("top", event.pageY + 15 + "px");
    })
    .on("mouseout", function (event, d) {
      // Stop audio and remove visual feedback first
      stopAudioPreview();
      removeAudioVisualFeedback(this);
      
      // Now reset colors after removing audio feedback
      d3.select(this).attr("fill", "#FFFFFF");
      
      // Unhighlight the corresponding text
      const textSelector = `text[data-genre="${d.genre.replace(/[^a-zA-Z0-9]/g, '')}"]`;
      const correspondingText = d3.select(textSelector);
      if (!correspondingText.empty()) {
        correspondingText.attr("fill", "white");
      }
      
      d3.select("#tooltip").style("opacity", 0);
    })
    .on("click", function (event, d) {
      if (currentView === 'genres') {
        // Switch to artists view for this genre
        switchToDrillDown(d.genre, 'artists');
      } else if (currentView === 'artists') {
        // Switch to tracks view for this artist
        switchToDrillDown(d.genre, 'songs');
      }
    });

  // Create labels
  const newLabels = globalG
    .selectAll("text")
    .data(positions)
    .enter()
    .append("text")
    .attr("class", "genre-label")
    .attr("data-genre", (d) => {
      console.log("Setting data-genre for text:", d.genre, "->", d.genre.replace(/[^a-zA-Z0-9]/g, ''));
      return d.genre.replace(/[^a-zA-Z0-9]/g, '');
    })
    .attr("x", (d) => d.originalX + 5)
    .attr("y", (d) => d.originalY - 5)
    .attr("fill", "white")
    .attr("font-size", "12px")
    .attr("font-family", "sans-serif")
    .attr("cursor", "pointer")
    .style("pointer-events", "all")
    .style("z-index", "10")
    .style("transition", "fill 0.2s ease")
    .text((d) => d.genre.length > 15 ? d.genre.substring(0, 15) + "..." : d.genre);
    
  console.log("Created", newLabels.size(), "text elements");
  
  // Debug: Check if data attributes were set
  newLabels.each(function(d) {
    const dataAttr = d3.select(this).attr("data-genre");
    console.log("Text element data-genre:", dataAttr, "for genre:", d.genre);
  });
  
  newLabels
    .on("mouseover", function (event, d) {
      console.log("=== TEXT HOVER START ===");
      console.log("Text hover:", d.genre);
      console.log("Text element:", this);
      console.log("Data attributes:", d3.select(this).attr("data-genre"));
      
      // Highlight the corresponding bubble
      const genreId = d.genre.replace(/[^a-zA-Z0-9]/g, '');
      const bubbleSelector = `circle[data-genre="${genreId}"]`;
      console.log("Looking for bubble with selector:", bubbleSelector);
      
      const correspondingBubble = d3.select(bubbleSelector);
      console.log("Found bubble:", !correspondingBubble.empty());
      console.log("Bubble element:", correspondingBubble.node());
      
      if (!correspondingBubble.empty()) {
        correspondingBubble.attr("fill", "#F59E0B");
        console.log("SUCCESS: Highlighted bubble");
      } else {
        console.log("ERROR: Bubble not found");
      }
      
      // Highlight the text itself (CSS will handle this)
      d3.select(this).attr("fill", "#F59E0B");

      // Get and play audio preview
      (async () => {
        const previewUrl = await getPreviewUrl(d);
        if (previewUrl) {
          playAudioPreview(previewUrl);
          addAudioVisualFeedback(this);
          addAudioVisualFeedback(correspondingBubble.node());
        }

        // Show tooltip for text (same as bubble)
        d3.select("#tooltip")
          .style("opacity", 1)
          .html(
            `<strong>${d.genre}</strong><br/>
             ${currentView === 'artists' ? 'Followers: ' + (d.followers || 'N/A') : 'Popularity: ' + (d.popularity || 'N/A')}<br/>
             ${currentView === 'artists' ? 'Artist' : currentView === 'songs' ? 'Song' : 'Genre'}${previewUrl ? '<br/><small>🔊 Playing preview...</small>' : '<br/><small>🔇 Preview unavailable</small>'}`,
          );
      })();
      console.log("=== TEXT HOVER END ===");
    })
    .on("mousemove", function (event) {
      d3.select("#tooltip")
        .style("left", event.pageX + 15 + "px")
        .style("top", event.pageY + 15 + "px");
    })
    .on("mouseout", function (event, d) {
      // Stop audio and remove visual feedback first
      stopAudioPreview();
      removeAudioVisualFeedback(this);
      
      // Unhighlight the corresponding bubble
      const genreId = d.genre.replace(/[^a-zA-Z0-9]/g, '');
      const bubbleSelector = `circle[data-genre="${genreId}"]`;
      const correspondingBubble = d3.select(bubbleSelector);
      if (!correspondingBubble.empty()) {
        removeAudioVisualFeedback(correspondingBubble.node());
        correspondingBubble.attr("fill", "#FFFFFF");
      }
      
      // Hide tooltip
      d3.select("#tooltip").style("opacity", 0);
    })
    .on("click", function (event, d) {
      if (currentView === 'genres') {
        // Switch to artists view for this genre
        switchToDrillDown(d.genre, 'artists');
      } else if (currentView === 'artists') {
        // Switch to tracks view for this artist
        switchToDrillDown(d.genre, 'tracks');
      }
    });

  // Update simulation tick handler
  globalSimulation.on("tick", () => {
    newCircles
      .attr("cx", (d: any) => d.x)
      .attr("cy", (d: any) => d.y);
    
    newLabels
      .attr("x", (d: any) => d.x + 5)
      .attr("y", (d: any) => d.y - 5);
  });
}

// --- App logic ---

// Function to highlight search results
function highlightSearchResults(searchTerm: string) {
  if (!searchTerm) {
    // Reset all nodes to normal appearance
    d3.selectAll("circle").attr("fill", "#FFFFFF").attr("opacity", 0.8);
    d3.selectAll("text").attr("fill", "white").attr("opacity", 0.8);
    return;
  }

  // Dim all nodes first
  d3.selectAll("circle").attr("fill", "#FFFFFF").attr("opacity", 0.3);
  d3.selectAll("text").attr("fill", "white").attr("opacity", 0.3);

  // Show matching results at normal opacity (no highlighting or enlarging)
  if (currentView === 'genres') {
    // Show matching genres at normal opacity
    d3.selectAll("circle").filter(function(d: any) {
      return d.genre.toLowerCase().includes(searchTerm);
    }).attr("opacity", 0.8);

    d3.selectAll("text").filter(function(d: any) {
      return d.genre.toLowerCase().includes(searchTerm);
    }).attr("opacity", 0.8);
  } else {
    // Show matching artists or songs at normal opacity
    d3.selectAll("circle").filter(function(d: any) {
      return d.genre.toLowerCase().includes(searchTerm);
    }).attr("opacity", 0.8);

    d3.selectAll("text").filter(function(d: any) {
      return d.genre.toLowerCase().includes(searchTerm);
    }).attr("opacity", 0.8);
  }
}

// Function to refresh data with new time range
async function refreshData() {
  try {
    const accessToken = await getValidToken();
    
    // Fetch new data with updated time range
    const topArtists = await fetchTopArtists(accessToken, TIME_RANGE, LIMIT);
    const topTracks = await fetchTopTracks(accessToken, TIME_RANGE, LIMIT);
    
    const artistIDsFromTopTracks = getArtistIDsFromTracks(topTracks);
    const artistsFromTopTracks = await fetchSeveralArtists(accessToken, artistIDsFromTopTracks);
    
    const enrichedTopTrackArtists = await fetchAndMergeArtistData(artistsFromTopTracks);
    const enrichedTopArtists = await fetchAndMergeArtistData(topArtists);
    
    // Store data globally for use in drill-down
    globalEnrichedTopArtists = enrichedTopArtists;
    globalTopTracks = topTracks;
    
    // Recalculate genres
    const topArtistGenres = calculateTopGenresFromArtists(enrichedTopArtists);
    const topSongGenres = calculateTopGenresFromTracks(enrichedTopTrackArtists);
    parseArtistsToGenres(enrichedTopArtists, topArtistGenres);
    parseArtistsToGenres(enrichedTopTrackArtists, topSongGenres);
    const mergedGenreDatabase = mergeGenreLists(topArtistGenres, topSongGenres);
    await updateGenresWithCoordinates(mergedGenreDatabase);
    
    // Store genre database globally
    globalMergedGenreDatabase = mergedGenreDatabase;
    
    // Create positions using the stored scales
    const originalPositions = mergedGenreDatabase.map(d => ({
      ...d,
      originalX: globalXScale(parseInt(d.coordinates.x.toString())),
      originalY: globalYScale(parseInt(d.coordinates.y.toString()))
    }));
    
    // Update visualization
    currentView = 'genres';
    selectedGenre = null;
    updateVisualization(mergedGenreDatabase);
    
  } catch (error) {
    console.error("Error refreshing data:", error);
  }
}

async function loadApp(accessToken: string) {
  const profile = await fetchProfile(accessToken);
  const topArtists = await fetchTopArtists(accessToken, TIME_RANGE, LIMIT);
  const topTracks = await fetchTopTracks(accessToken, TIME_RANGE, LIMIT);
  const artist = await fetchArtistProfile(accessToken, ARTIST_PROFILE_ID);

  const artistIDsFromTopTracks = getArtistIDsFromTracks(topTracks);
  const artistsFromTopTracks = await fetchSeveralArtists(
    accessToken,
    artistIDsFromTopTracks,
  );

  const enrichedTopTrackArtists: {
    id: string;
    genres: string[];
    name: string;
  }[] = await fetchAndMergeArtistData(artistsFromTopTracks);

  const enrichedTopArtists: { id: string; genres: string[]; name: string }[] =
    await fetchAndMergeArtistData(topArtists);

  // Store data globally for use in drill-down
  globalEnrichedTopArtists = enrichedTopArtists;
  globalTopTracks = topTracks;

  //const artistDatabase to store artists from both top artists and top tracks
  //list of artist objects
  //id, name uri, source (top artists or top tracks?), associatedTopTracks
  //some sort of filter to distinguish which items to calculate (top artists vs. top tracks)

  //step 1
  //query spotify's api for top artists-> list of metadata-enriched artists
  //2) take top artists, pass into my api -> genre-enriched artists
  //3) different call to spotify's api for top tracks
  //4) call to spotify api -> get enriched metadata for artists from top tracks
  //5) pass enriched metadata array of artists (from top tracks) -> get genre enriched versions

  //two genre lists with genres and scores filled in. Then add artists, then combine them- then get coordinates
  const topArtistGenres = calculateTopGenresFromArtists(enrichedTopArtists);
  const topSongGenres = calculateTopGenresFromTracks(enrichedTopTrackArtists);
  parseArtistsToGenres(enrichedTopArtists, topArtistGenres);
  parseArtistsToGenres(enrichedTopTrackArtists, topSongGenres);
  const mergedGenreDatabase = mergeGenreLists(topArtistGenres, topSongGenres);
  await updateGenresWithCoordinates(mergedGenreDatabase);
  
  // Store genre database globally
  globalMergedGenreDatabase = mergedGenreDatabase;

  console.log(
    "profile:",
    profile,
    "top artists:",
    topArtists,
    "top tracks:",
    topTracks,
    "artist:",
    artist,
    "enriched top artists:",
    enrichedTopArtists,
    "enriched artists from top tracks:",
    enrichedTopTrackArtists,
  );
  console.log("top genres based on top artists:", topArtistGenres);
  console.log("top genres based on top tracks:", topSongGenres);
  console.log("merged genre database (unranked):", mergedGenreDatabase);
  console.log("coords:", mergedGenreDatabase[0].coordinates.x);

  //NORMALIZED GENRE MAPPING
  // Calculate available space for the content area
  const contentElement = document.getElementById("content");
  const contentRect = contentElement?.getBoundingClientRect();
  const svgWidth = contentRect?.width || window.innerWidth;
  const svgHeight = contentRect?.height || window.innerHeight;

  const xValues = mergedGenreDatabase.map((d) =>
    parseInt(d.coordinates.x.toString()),
  );
  const yValues = mergedGenreDatabase.map((d) =>
    parseInt(d.coordinates.y.toString()),
  );

  const xMin = d3.min(xValues) ?? 0;
  const xMax = d3.max(xValues) ?? svgWidth;
  const yMin = d3.min(yValues) ?? 0;
  const yMax = d3.max(yValues) ?? svgHeight;

  const horizontalPadding = 80;
  const xScale = d3
    .scaleLinear()
    .domain([xMin, xMax])
    .range([horizontalPadding, svgWidth - horizontalPadding]);

  const verticalPadding = 80;
  const yScale = d3
    .scaleLinear()
    .domain([yMin, yMax])
    .range([verticalPadding, svgHeight - verticalPadding]);

  // Store scales globally for use in refreshData
  globalXScale = xScale;
  globalYScale = yScale;

  // Create SVG that fills the content area
  const contentDiv = d3.select("#content");
  const svg = contentDiv
    .append("svg")
    .attr("viewBox", `0 0 ${svgWidth} ${svgHeight}`)
    .attr("preserveAspectRatio", "xMidYMid meet")
    .style("width", "100%")
    .style("height", "100%")
    .style("background-color", "transparent");

  // Add zoom behavior for dynamic node positioning
  let currentZoom = 1;
  const zoom = d3.zoom<SVGSVGElement, unknown>()
    .scaleExtent([0.1, 10])
    .on("zoom", (event) => {
      const { transform } = event;
      currentZoom = transform.k;
      
      // Apply transformation to the entire group
      g.attr("transform", transform);
      
      // Update force simulation based on zoom level
      updateForceSimulation(currentZoom);
    });

  svg.call(zoom);

  // Set global references
  globalSvg = svg;
  globalZoom = zoom;

  // Create a group for all visualization elements
  const g = svg.append("g");
  globalG = g; // Set global reference

  // Function to get artists for a specific genre
  function getArtistsForGenre(genreName: string, enrichedArtists: any[]) {
    return enrichedArtists.filter(artist => 
      artist.genres && artist.genres.includes(genreName)
    ).slice(0, 20); // Limit to top 20 artists
  }

  // Function to get songs for a specific genre
  function getSongsForGenre(genreName: string, enrichedArtists: any[], topTracks: any) {
    const genreArtists = getArtistsForGenre(genreName, enrichedArtists);
    const genreArtistIds = new Set(genreArtists.map(a => a.id));
    
    return topTracks.items.filter((track: any) =>
      track.artists && track.artists.some((artist: any) => genreArtistIds.has(artist.id))
    ).slice(0, 20); // Limit to top 20 songs
  }

  // Function to create drill-down data
  function createDrillDownData(genreName: string, type: 'artists' | 'songs') {
    if (type === 'artists') {
      const artists = getArtistsForGenre(genreName, enrichedTopArtists);
      return artists.map((artist, index) => ({
        ...artist,
        genre: artist.name,
        score: 1 - (index * 0.05), // Decreasing score based on ranking
        coordinates: {
          x: Math.random() * 1000 - 500, // Random initial positions
          y: Math.random() * 1000 - 500
        }
      }));
    } else {
      const songs = getSongsForGenre(genreName, enrichedTopArtists, topTracks);
      return songs.map((song, index) => ({
        ...song,
        genre: song.name,
        score: 1 - (index * 0.05),
        coordinates: {
          x: Math.random() * 1000 - 500,
          y: Math.random() * 1000 - 500
        }
      }));
    }
  }

  // Function to switch views
  function switchToDrillDown(genreName: string, type: 'artists' | 'songs') {
    selectedGenre = genreName;
    currentView = type;
    
    // Show back button
    document.getElementById('backButton')?.classList.remove('hidden');
    
    // Update filter text
    document.getElementById('filterText')!.textContent = type === 'artists' ? 'Songs' : 'Artists';
    
    // Get drill-down data
    const drillDownData = createDrillDownData(genreName, type);
    
    // Update visualization with new data
    updateVisualization(drillDownData);
  }

  // Function to return to genre view
  function backToGenres() {
    currentView = 'genres';
    selectedGenre = null;
    
    // Hide back button
    document.getElementById('backButton')?.classList.add('hidden');
    
    // Reset filter text
    document.getElementById('filterText')!.textContent = 'Artists';
    
    // Update visualization with original genre data
    updateVisualization(mergedGenreDatabase);
  }

  // Function to update visualization with new data
  function updateVisualization(data: any[]) {
    // Remove existing elements
    g.selectAll("*").remove();
    
    // Create new positions for simulation using global scales
    const newPositions = data.map(d => ({
      ...d,
      originalX: d.originalX || (globalXScale ? globalXScale(parseInt(d.coordinates?.x || 0)) : parseInt(d.coordinates?.x || 0)),
      originalY: d.originalY || (globalYScale ? globalYScale(parseInt(d.coordinates?.y || 0)) : parseInt(d.coordinates?.y || 0))
    }));
    
    // Update simulation data
    simulation.nodes(newPositions);
    
    // Create new circles and labels
    createVisualizationElements(newPositions);
    
    // Restart simulation
    simulation.alpha(0.3).restart();
  }

  // Function to create visualization elements
  function createVisualizationElements(positions: any[]) {
    // Create circles
    const newCircles = g
      .selectAll("circle")
      .data(positions)
      .enter()
      .append("circle")
      .attr("cx", (d) => d.originalX)
      .attr("cy", (d) => d.originalY)
      .attr("r", (d) => (d.score * 50 + 2) * 0.7) // Slightly smaller for drill-down
      .attr("fill", "#FFFFFF")
      .attr("stroke", "#FFFFFF")
      .attr("stroke-width", 2)
      .attr("opacity", 0.8)
      .on("mouseover", function (event, d) {
        d3.select(this).attr("fill", "#F59E0B");

        // Get and play audio preview
        (async () => {
          const previewUrl = await getPreviewUrl(d);
          if (previewUrl) {
            playAudioPreview(previewUrl);
            addAudioVisualFeedback(this);
          }

          d3.select("#tooltip")
            .style("opacity", 1)
            .html(
              `<strong>${d.genre}</strong><br/>
               ${currentView === 'artists' ? 'Followers: ' + (d.followers || 'N/A') : 'Popularity: ' + (d.popularity || 'N/A')}<br/>
               ${currentView === 'artists' ? 'Artist' : currentView === 'songs' ? 'Song' : 'Genre'}${previewUrl ? '<br/><small>🔊 Playing preview...</small>' : '<br/><small>🔇 Preview unavailable</small>'}`,
            );
        })();
      })
      .on("mousemove", function (event) {
        d3.select("#tooltip")
          .style("left", event.pageX + 15 + "px")
          .style("top", event.pageY + 15 + "px");
      })
      .on("mouseout", function () {
        // Stop audio and remove visual feedback first
        stopAudioPreview();
        removeAudioVisualFeedback(this);
        
        // Now reset color
        d3.select(this).attr("fill", "#FFFFFF");
        
        d3.select("#tooltip").style("opacity", 0);
      })
      .on("click", function (event, d) {
        if (currentView === 'genres') {
          // Switch to artists view for this genre
          switchToDrillDown(d.genre, 'artists');
        } else if (currentView === 'artists') {
          // Switch to songs view for this genre
          switchToDrillDown(selectedGenre, 'songs');
        }
      });

    // Create labels
    const newLabels = g
      .selectAll("text")
      .data(positions)
      .enter()
      .append("text")
      .attr("class", "genre-label")
      .attr("x", (d) => d.originalX + 5)
      .attr("y", (d) => d.originalY - 5)
      .attr("fill", "white")
      .attr("font-size", "12px")
      .attr("font-family", "sans-serif")
      .text((d) => d.genre.length > 15 ? d.genre.substring(0, 15) + "..." : d.genre)
      .on("mouseover", function (event, d) {
        // Highlight the corresponding bubble
        const bubbleIndex = positions.indexOf(d);
        const correspondingBubble = newCircles.filter((_, i) => i === bubbleIndex);
        if (!correspondingBubble.empty()) {
          correspondingBubble.attr("fill", "#F59E0B");
        }
        
        // Highlight the text itself
        d3.select(this).attr("fill", "#F59E0B");

        // Get and play audio preview
        (async () => {
          const previewUrl = await getPreviewUrl(d);
          if (previewUrl) {
            playAudioPreview(previewUrl);
            addAudioVisualFeedback(this);
            addAudioVisualFeedback(correspondingBubble.node());
          }

          // Show tooltip
          d3.select("#tooltip")
            .style("opacity", 1)
            .html(
              `<strong>${d.genre}</strong><br/>
               ${currentView === 'artists' ? 'Followers: ' + (d.followers || 'N/A') : 'Popularity: ' + (d.popularity || 'N/A')}<br/>
               ${currentView === 'artists' ? 'Artist' : currentView === 'songs' ? 'Song' : 'Genre'}${previewUrl ? '<br/><small>🔊 Playing preview...</small>' : '<br/><small>🔇 Preview unavailable</small>'}`,
            );
        })();
      })
      .on("mousemove", function (event) {
        d3.select("#tooltip")
          .style("left", event.pageX + 15 + "px")
          .style("top", event.pageY + 15 + "px");
      })
      .on("mouseout", function (event, d) {
        // Stop audio and remove visual feedback first
        stopAudioPreview();
        removeAudioVisualFeedback(this);
        
        // Unhighlight the corresponding bubble
        const bubbleIndex = positions.indexOf(d);
        const correspondingBubble = newCircles.filter((_, i) => i === bubbleIndex);
        if (!correspondingBubble.empty()) {
          removeAudioVisualFeedback(correspondingBubble.node());
          correspondingBubble.attr("fill", "#FFFFFF");
        }
        
        // Hide tooltip
        d3.select("#tooltip").style("opacity", 0);
      });

    // Update simulation tick handler
    simulation.on("tick", () => {
      newCircles
        .attr("cx", (d: any) => d.x)
        .attr("cy", (d: any) => d.y);
      
      newLabels
        .attr("x", (d: any) => d.x + 5)
        .attr("y", (d: any) => d.y - 5);
    });
  }
  const originalPositions = mergedGenreDatabase.map(d => ({
    ...d,
    originalX: xScale(parseInt(d.coordinates.x.toString())),
    originalY: yScale(parseInt(d.coordinates.y.toString()))
  }));

  // Initialize force simulation with proper typing
  const simulation = d3.forceSimulation<any>(originalPositions)
    .force("x", d3.forceX<any>(d => d.originalX).strength(0.1))
    .force("y", d3.forceY<any>(d => d.originalY).strength(0.1))
    .force("charge", d3.forceManyBody<any>().strength(-50))
    .force("collide", d3.forceCollide<any>().radius(d => (d.score * 50 + 2) + 5))
    .alphaDecay(0.01)
    .stop();

  // Set global simulation reference
  globalSimulation = simulation;

  // Function to update force simulation based on zoom
  function updateForceSimulation(zoomLevel: number) {
    if (zoomLevel > 2.0) {
      // Only spread out when significantly zoomed in
      simulation
        .force("x", d3.forceX<any>(d => d.originalX).strength(0.1))
        .force("y", d3.forceY<any>(d => d.originalY).strength(0.1))
        .force("charge", d3.forceManyBody<any>().strength(-50 * zoomLevel))
        .alpha(0.2)
        .restart();
    } else {
      // Keep at original positions when zoomed out or slightly zoomed in
      simulation
        .force("x", d3.forceX<any>(d => d.originalX).strength(0.5))
        .force("y", d3.forceY<any>(d => d.originalY).strength(0.5))
        .force("charge", d3.forceManyBody<any>().strength(-20))
        .alpha(0.3)
        .restart();
    }
  }

  // Update positions on each simulation tick - handled in createVisualizationElements

  // Add event listeners for UI controls
  document.getElementById('filterToggle')?.addEventListener('click', () => {
    if (selectedGenre && currentView !== 'genres') {
      const newType = currentView === 'artists' ? 'songs' : 'artists';
      switchToDrillDown(selectedGenre, newType);
    }
  });

  document.getElementById('backButton')?.addEventListener('click', backToGenres);

  // Reset button functionality
  document.getElementById('resetButton')?.addEventListener('click', () => {
    // Reset zoom
    svg.transition().duration(750).call(
      zoom.transform,
      d3.zoomIdentity
    );
    
    // Only reset to genre view if we're not already in a drill-down view
    if (currentView === 'genres') {
      // We're already in genre view, just reset the visualization
      updateVisualization(globalMergedGenreDatabase);
    } else {
      // We're in a drill-down view, stay in the current view but reset the data
      if (selectedGenre) {
        const drillDownData = createDrillDownData(selectedGenre, currentView as 'artists' | 'songs');
        updateVisualization(drillDownData);
      }
    }
    
    // Reset force simulation
    updateForceSimulation(1);
  });

  // Search functionality
  const searchInput = document.querySelector('input[type="text"]') as HTMLInputElement;
  searchInput?.addEventListener('input', (e) => {
    const searchTerm = (e.target as HTMLInputElement).value.toLowerCase();
    highlightSearchResults(searchTerm);
  });

  // Time range selector
  document.getElementById('timeRangeSelector')?.addEventListener('change', async (e) => {
    const newTimeRange = (e.target as HTMLSelectElement).value;
    TIME_RANGE = newTimeRange;
    
    // Reload data with new time range
    await refreshData();
  });

  // Initialize with genre data
  createVisualizationElements(originalPositions);

  //contour map
  const genreData = mergedGenreDatabase;
  genreData.forEach((d) => {
    d.coordinates.x = parseInt(d.coordinates.x.toString());
    d.coordinates.y = parseInt(d.coordinates.y.toString());
  });

  populateUI(profile, topArtists, topTracks, artist);
}

// --- Auth ---

export async function redirectToAuthCodeFlow(): Promise<void> {
  const verifier = generateCodeVerifier(128);
  const challenge = await generateCodeChallenge(verifier);

  localStorage.setItem("pkce_verifier", verifier);

  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    code_challenge_method: "S256",
    code_challenge: challenge,
  });

  window.location.href = `https://accounts.spotify.com/authorize?${params.toString()}`;
}

function generateCodeVerifier(length: number): string {
  const possible =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const values = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(values)
    .map((x) => possible[x % possible.length])
    .join("");
}

async function generateCodeChallenge(codeVerifier: string): Promise<string> {
  const data = new TextEncoder().encode(codeVerifier);
  const digest = await window.crypto.subtle.digest("SHA-256", data);
  return btoa(String.fromCharCode.apply(null, [...new Uint8Array(digest)]))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export async function getAccessToken(code: string): Promise<string> {
  const verifier = localStorage.getItem("pkce_verifier");
  console.log("Debug - PKCE verifier:", verifier);
  console.log("Debug - Authorization code:", code);
  console.log("Debug - Client ID:", CLIENT_ID);
  console.log("Debug - Redirect URI:", REDIRECT_URI);
  
  if (!verifier) {
    console.error("PKCE verifier missing. This usually happens when:");
    console.error("1. The authorization flow was interrupted");
    console.error("2. localStorage was cleared");
    console.error("3. The verifier expired");
    console.error("Please try authenticating again from the beginning.");
    throw new Error("No PKCE verifier found in localStorage. Please try authenticating again.");
  }

  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: verifier,
  });

  console.log("Debug - Request params:", params.toString());

  const result = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
  });

  if (!result.ok) {
    const errorText = await result.text();
    console.error("Spotify API error response:", errorText);
    throw new Error(
      `Token exchange failed: ${result.status} ${result.statusText}`,
    );
  }

  const { access_token, refresh_token, expires_in } = await result.json();

  localStorage.setItem("access_token", access_token);
  localStorage.setItem("refresh_token", refresh_token);
  localStorage.setItem("token_expiry", String(Date.now() + expires_in * 1000));
  localStorage.removeItem("pkce_verifier"); // single-use, clean up

  console.log("Access token: ", access_token);
  return access_token;
}

async function refreshAccessToken(): Promise<string> {
  const refreshToken = localStorage.getItem("refresh_token");
  if (!refreshToken) throw new Error("No refresh token available.");

  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });

  const result = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
  });

  if (!result.ok) throw new Error(`Token refresh failed: ${result.status}`);

  const { access_token, refresh_token, expires_in } = await result.json();

  localStorage.setItem("access_token", access_token);
  if (refresh_token) localStorage.setItem("refresh_token", refresh_token);
  localStorage.setItem("token_expiry", String(Date.now() + expires_in * 1000));

  return access_token;
}

async function getValidToken(): Promise<string> {
  const token = localStorage.getItem("access_token");
  const expiry = parseInt(localStorage.getItem("token_expiry") ?? "0");

  if (token && Date.now() < expiry - 60_000) return token; // still valid (60s buffer)

  if (localStorage.getItem("refresh_token")) return await refreshAccessToken();

  throw new Error("No valid token — user must re-authenticate.");
}

// --- Spotify API ---

async function fetchProfile(token: string): Promise<UserProfile> {
  const result = await fetch("https://api.spotify.com/v1/me", {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });
  return await result.json();
}

async function fetchTopArtists(
  token: string,
  timeRange: string,
  limit: string,
): Promise<any> {
  const result = await fetch(
    "https://api.spotify.com/v1/me/top/artists?time_range=" +
      timeRange +
      "&limit=" +
      limit,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return await result.json();
}

async function fetchTopTracks(
  token: string,
  timeRange: string,
  limit: string,
): Promise<any> {
  const result = await fetch(
    "https://api.spotify.com/v1/me/top/tracks?time_range=" +
      timeRange +
      "&limit=" +
      limit,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    },
  );

  return await result.json();
}

async function fetchWeeklyTopData(token: string): Promise<{artist: any, song: any}> {
  try {
    // Fetch short-term data (approximately 4 weeks, which includes last week)
    const [weeklyArtists, weeklyTracks] = await Promise.all([
      fetchTopArtists(token, "short_term", "1"), // Get top 1 artist
      fetchTopTracks(token, "short_term", "1")    // Get top 1 track
    ]);
    
    return {
      artist: weeklyArtists?.items?.[0] || null,
      song: weeklyTracks?.items?.[0] || null
    };
  } catch (error) {
    console.error("Error fetching weekly top data:", error);
    return { artist: null, song: null };
  }
}

async function fetchCurrentlyPlaying(token: string): Promise<any> {
  const result = await fetch(
    `https://api.spotify.com/v1/me/player/currently-playing`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    },
  );

  // Return null if nothing is playing (204 status)
  if (result.status === 204) {
    return null;
  }

  return await result.json();
}

function getArtistIDsFromTracks(tracks: trackList) {
  const artistIDs: string[] = [];
  tracks.items.forEach((track: any) => {
    artistIDs.push(track.artists[0].id);
  });
  return artistIDs;
}

async function fetchGenres(artistIds: string[]) {
  const response = await fetch(
    `http://127.0.0.1:8000/get-genres/?artistIds=${artistIds.join(
      "&artistIds=",
    )}`,
  );
  const data = await response.json();
  return data;
}

async function fetchArtistProfile(
  token: string,
  artistProfileId: string,
): Promise<any> {
  const result = await fetch(
    "https://api.spotify.com/v1/artists/" + artistProfileId,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return await result.json();
}

async function fetchSeveralArtists(token: string, artistIDs: string[]) {
  let idString: string = "";
  artistIDs.forEach((id: string) => {
    idString += id + ",";
  });

  const result = await fetch(
    "https://api.spotify.com/v1/artists/?ids=" + idString,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return await result.json();
}

async function fetchAndMergeArtistData(artists: artistList) {
  const formattedArtists = { items: artists.artists || artists.items || [] };
  console.log("formatted artists:", formattedArtists);
  const artistIds = getArtistIDs(formattedArtists);
  const genresDict = await fetchGenres(artistIds);
  const enrichedArtists = formattedArtists.items.map((artist) => ({
    ...artist,
    genres: [...new Set([...artist.genres, ...(genresDict[artist.id] || [])])],
  }));

  return enrichedArtists;
}

function getArtistIDs(artists: any) {
  const artistList = artists.items || artists.artists || [];
  return artistList.map((artist: any) => artist.id);
}

function calculateTopGenresFromArtists(
  enrichedArtistsDict: Array<{ id: string; genres: string[] }>,
) {
  const genreList: Genres = [];

  enrichedArtistsDict.forEach((artist, index) => {
    const weight = 1 / (index + 1);
    const numGenres = artist.genres.length || 1;

    artist.genres.forEach((genre) => {
      const existingGenre = genreList.find((g) => g.genre === genre);

      if (existingGenre) {
        existingGenre.score += weight / numGenres;
      } else {
        genreList.push({
          genre: genre,
          artists: [],
          coordinates: { x: 0, y: 0 },
          score: weight / numGenres,
        });
      }
    });
  });

  return genreList.sort((a, b) => b.score - a.score);
}

function calculateTopGenresFromTracks(
  enrichedArtistsDict: Array<{ id: string; genres: string[] }>,
) {
  const genreList: Genres = [];

  enrichedArtistsDict.forEach((artist, index) => {
    const weight = 1 / (index + 1);
    const numGenres = artist.genres.length || 1;

    artist.genres.forEach((genre) => {
      const existingGenre = genreList.find((g) => g.genre === genre);

      if (existingGenre) {
        existingGenre.score += weight / numGenres;
      } else {
        genreList.push({
          genre: genre,
          artists: [],
          coordinates: { x: 0, y: 0 },
          score: weight / numGenres,
        });
      }
    });
  });

  return genreList.sort((a, b) => b.score - a.score);
}

function parseArtistsToGenres(
  enrichedArtistsDict: Array<{ id: string; genres: string[]; name: string }>,
  genreList: Genres,
): Genres {
  enrichedArtistsDict.forEach((artist) => {
    artist.genres.forEach((genre) => {
      const existingGenre = genreList.find((g) => g.genre === genre);

      if (existingGenre) {
        if (!existingGenre.artists.includes(artist.name)) {
          existingGenre.artists.push(artist.name);
        }
      } else {
        genreList.push({
          genre: genre,
          artists: [artist.name],
          coordinates: { x: 0, y: 0 },
          score: 0,
        });
      }
    });
  });

  return genreList;
}

function mergeGenreLists(
  list1: Genres,
  list2: Genres,
  artistWeight: number = 0.5,
  songWeight: number = 0.5,
): Genres {
  const mergedGenres: Genres = [];

  function addOrMergeGenre(genre: Genre, weight: number) {
    const existingGenre = mergedGenres.find((g) => g.genre === genre.genre);

    if (existingGenre) {
      genre.artists.forEach((artist) => {
        if (!existingGenre.artists.includes(artist)) {
          existingGenre.artists.push(artist);
        }
      });
      existingGenre.score += genre.score * weight;
    } else {
      mergedGenres.push({
        genre: genre.genre,
        artists: [...genre.artists],
        coordinates: genre.coordinates,
        score: genre.score * weight,
      });
    }
  }

  list1.forEach((genre) => addOrMergeGenre(genre, artistWeight));
  list2.forEach((genre) => addOrMergeGenre(genre, songWeight));

  return mergedGenres.sort((a, b) => b.score - a.score);
}

async function fetchGenreCoordinates(genres: string[]): Promise<{
  [genre: string]: {
    coordinates: { x: number; y: number };
    color: string;
    font_size: string;
  };
}> {
  const response = await fetch(
    `http://127.0.0.1:8000/get-genre-coordinates/?genres=${genres
      .map((genre) => encodeURIComponent(genre))
      .join("&genres=")}`,
  );
  const data = await response.json();
  return data;
}

async function updateGenresWithCoordinates(combinedGenres: Genres) {
  const genreNames = combinedGenres.map((genre) => genre.genre);
  
  // Only fetch coordinates for genres we haven't seen before
  const newGenres = genreNames.filter(genre => !storedGenreCoordinates[genre]);
  
  if (newGenres.length > 0) {
    const coordinatesData = await fetchGenreCoordinates(newGenres);
    
    // Store the new coordinates
    Object.keys(coordinatesData).forEach(genre => {
      storedGenreCoordinates[genre] = coordinatesData[genre].coordinates;
    });
  }
  
  // Apply stored coordinates to all genres
  combinedGenres.forEach((genre) => {
    if (storedGenreCoordinates[genre.genre]) {
      genre.coordinates = storedGenreCoordinates[genre.genre];
    }
  });
  
  return combinedGenres;
}

function populateUI(
  profile: UserProfile,
  topArtists: any = { items: [] },
  topTracks: any = { items: [] },
  artist: artistProfile,
) {
  // Store profile data globally for modal access
  globalProfile = profile;
  globalTopTracks = topTracks;
  
  // Check if any tracks have preview URLs for audio preview feature
  if (topTracks.items && topTracks.items.length > 0) {
    const tracksWithPreviews = topTracks.items.filter((track: any) => track.preview_url);
    console.log('Audio Preview System:', tracksWithPreviews.length, 'of', topTracks.items.length, 'tracks have preview URLs');
    
    if (tracksWithPreviews.length === 0) {
      console.log('Note: Audio previews not available - Spotify API restrictions or region limitations');
    }
  }

  // Store data in localStorage for profile page access
  localStorage.setItem('spotifyProfile', JSON.stringify(profile));
  localStorage.setItem('spotifyTopTracks', JSON.stringify(topTracks));

  // Only add event listeners for elements that exist on the current page
  const checkbox = document.getElementById("showGenreNames") as HTMLInputElement;
  if (checkbox) {
    checkbox.addEventListener("change", () => {
      const show = checkbox.checked;
      d3.selectAll(".genre-label").style("display", show ? "block" : "none");
    });
  }
  
  // Only update elements that exist on the current page
  const displayNameElement = document.getElementById("displayName");
  if (displayNameElement) displayNameElement.innerText = profile.display_name;
  
  if (profile.images[0]) {
    const avatarElement = document.getElementById("avatar");
    if (avatarElement) {
      const profileImage = new Image(200, 200);
      profileImage.src = profile.images[0].url;
      avatarElement.appendChild(profileImage);
    }
  }
  
  // Only update elements that exist in the current HTML
  const idElement = document.getElementById("id");
  if (idElement) idElement.innerText = profile.id;
  
  const emailElement = document.getElementById("email");
  if (emailElement) emailElement.innerText = profile.email;
  
  const uriElement = document.getElementById("uri");
  if (uriElement) {
    uriElement.innerText = profile.uri;
    uriElement.setAttribute("href", profile.external_urls.spotify);
  }
  
  const urlElement = document.getElementById("url");
  if (urlElement) {
    urlElement.innerText = profile.href;
    urlElement.setAttribute("href", profile.href);
  }
  
  const imgUrlElement = document.getElementById("imgUrl");
  if (imgUrlElement) {
    imgUrlElement.innerText = profile.images[0]?.url ?? "(no profile image)";
  }

  // Add avatar click listener for profile page navigation
  const avatar = document.getElementById("avatar");
  if (avatar) {
    avatar.addEventListener("click", () => {
      console.log("Avatar clicked! Navigating to profile page...");
      window.location.href = "profile.html";
    });
  }

  const topArtistsContainer = document.getElementById("topArtists");
  if (topArtistsContainer) {
    try {
      topArtists.items.forEach((artist: any) => {
        const artistElement = document.createElement("div");
        artistElement.innerText = artist.name;
        topArtistsContainer.appendChild(artistElement);
      });
    } catch (error) {
      console.error("Error fetching top artists:", error);
      topArtistsContainer.innerText = "Failed to load top artists.";
    }
  }

  const topTracksContainer = document.getElementById("topTracks");
  if (topTracksContainer) {
    try {
      topTracks.items.forEach((track: any) => {
        const trackElement = document.createElement("div");
        trackElement.innerText = track.name;
        topTracksContainer.appendChild(trackElement);
      });
    } catch (error) {
      console.error("Error fetching top tracks:", error);
      topTracksContainer.innerText = "Failed to load top tracks.";
    }
  }

  // Only update artist elements if they exist
  const artistNameElement = document.getElementById("artistName");
  if (artistNameElement) artistNameElement.innerText = artist.name;
  
  if (artist.images[0]) {
    const artistAvatarElement = document.getElementById("artistAvatar");
    if (artistAvatarElement) {
      const artistImage = new Image(200, 200);
      artistImage.src = artist.images[0].url;
      artistAvatarElement.appendChild(artistImage);
    }
  }
  
  const artistIdElement = document.getElementById("artistId");
  if (artistIdElement) artistIdElement.innerText = artist.id;
  const artistGenresContainer = document.getElementById("artistGenres");
  if (artistGenresContainer) {
    try {
      if (artist.genres.length == 0) {
        artistGenresContainer.innerText =
          "No genres attributed to this artist.";
      }
      artist.genres.forEach((genre: any) => {
        artistGenresContainer.innerText += genre + ", ";
      });
    } catch (error) {
      console.error("Error fetching artist genres:", error);
    }
  }
}

// const genresContainer = document.getElementById("topGenres");
// if (genresContainer) {
//   try {
//     // Iterate through topArtistGenres and create a formatted display
//     for (const [artistId, genres] of Object.entries(artistGenres)) {
//       const artistInfo = document.createElement("p");
//       artistInfo.textContent = `${artistId}: ${genres.join(", ")}`; // Convert array to comma-separated string
//       genresContainer.appendChild(artistInfo);
//     }
//   } catch (error) {
//     console.error("Error fetching genres:", error);
//     genresContainer.innerText =
//       "Failed to load genres dictionary from backend.";
//   }
// }

// // //map genres using d3
// function plotGenres(genres: GenreData[]) {
//   const svg = d3.select("#genre-map");
//   const width = +svg.attr("width");
//   const height = +svg.attr("height");

//   const xScale = d3
//     .scaleBand()
//     .domain(genres.map((d) => d.genre))
//     .range([0, width])
//     .padding(0.1);

//   const yScale = d3
//     .scaleLinear()
//     .domain([0, d3.max(genres, (d) => d.value) || 0])
//     .range([height, 0]);

//   // Draw bars
//   svg
//     .selectAll("rect")
//     .data(genres)
//     .enter()
//     .append("rect")
//     .attr("x", (d) => xScale(d.genre) || 0)
//     .attr("y", (d) => yScale(d.value))
//     .attr("width", xScale.bandwidth())
//     .attr("height", (d) => height - yScale(d.value))
//     .attr("fill", "steelblue");

//   // Add labels
//   svg
//     .selectAll("text")
//     .data(genres)
//     .enter()
//     .append("text")
//     .attr("x", (d) => (xScale(d.genre) || 0) + xScale.bandwidth() / 2)
//     .attr("y", (d) => yScale(d.value) - 5)
//     .attr("text-anchor", "middle")
//     .text((d) => d.genre)
//     .style("font-size", "12px")
//     .style("fill", "#333");
// }

// --- Audio Preview System ---

let currentAudio: HTMLAudioElement | null = null;
let audioTimeout: number | null = null;
let isAudioPlaying = false;

// MusicBrainz API integration
interface MusicBrainzRecording {
  id: string;
  title: string;
  artist: string;
  releases?: Array<{
    id: string;
    title: string;
  }>;
  relations?: Array<{
    type: string;
    url: {
      resource: string;
    };
  }>;
}

interface MusicBrainzSearchResponse {
  recordings: MusicBrainzRecording[];
}

// MusicBrainz API functions
async function searchMusicBrainzRecording(trackName: string, artistName: string): Promise<MusicBrainzRecording | null> {
  try {
    // Clean and format search terms
    const cleanTrack = trackName.replace(/\([^)]*\)/g, '').trim();
    const cleanArtist = artistName.replace(/\([^)]*\)/g, '').trim();
    
    const query = `recording:"${cleanTrack}" AND artist:"${cleanArtist}"`;
    const url = `https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(query)}&fmt=json&limit=5`;
    
    console.log('Searching MusicBrainz for:', query);
    
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'hum.fm/1.0 (music-discovery-app@example.com)'
      }
    });
    
    if (!response.ok) {
      console.error('MusicBrainz API error:', response.status);
      return null;
    }
    
    const data: MusicBrainzSearchResponse = await response.json();
    
    if (data.recordings && data.recordings.length > 0) {
      console.log('Found MusicBrainz recordings:', data.recordings.length);
      return data.recordings[0]; // Return the best match
    }
    
    return null;
  } catch (error) {
    console.error('Error searching MusicBrainz:', error);
    return null;
  }
}

async function getMusicBrainzPreviewUrl(recordingId: string): Promise<string | null> {
  try {
    const url = `https://musicbrainz.org/ws/2/recording/${recordingId}?inc=url-rels&fmt=json`;
    
    console.log('Fetching MusicBrainz recording details for:', recordingId);
    
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'hum.fm/1.0 (music-discovery-app@example.com)'
      }
    });
    
    if (!response.ok) {
      console.error('MusicBrainz details API error:', response.status);
      return null;
    }
    
    const recording = await response.json();
    console.log('MusicBrainz recording relations:', recording.relations?.length || 0);
    
    // Look for streaming URLs in relations
    if (recording.relations) {
      console.log('Available relation types:', recording.relations.map(r => r.type));
      
      for (const relation of recording.relations) {
        console.log('Relation:', relation.type, 'URL:', relation.url?.resource);
        
        // Check for various streaming and video platforms
        const resource = relation.url?.resource;
        if (resource) {
          // YouTube URLs
          if (resource.includes('youtube.com') || resource.includes('youtu.be')) {
            console.log('Found YouTube URL:', resource);
            return resource;
          }
          // SoundCloud URLs  
          if (resource.includes('soundcloud.com')) {
            console.log('Found SoundCloud URL:', resource);
            return resource;
          }
          // Bandcamp URLs
          if (resource.includes('bandcamp.com')) {
            console.log('Found Bandcamp URL:', resource);
            return resource;
          }
          // Other streaming platforms
          if (relation.type === 'streaming' || relation.type === 'free-streaming' || relation.type === 'video') {
            console.log('Found streaming/video URL:', resource);
            return resource;
          }
        }
      }
    }
    
    console.log('No suitable preview URLs found in MusicBrainz relations');
    return null;
  } catch (error) {
    console.error('Error getting MusicBrainz preview:', error);
    return null;
  }
}

// Cache for results to avoid repeated API calls
const musicBrainzCache = new Map<string, Promise<string | null>>();
const youtubeCache = new Map<string, Promise<string | null>>();
const appleMusicCache = new Map<string, Promise<string | null>>();

// Apple iTunes API integration - BEST OPTION for audio previews
async function searchAppleMusicPreview(trackName: string, artistName: string): Promise<string | null> {
  try {
    // Clean and format search terms
    const cleanTrack = trackName.replace(/\([^)]*\)/g, '').trim();
    const cleanArtist = artistName.replace(/\([^)]*\)/g, '').trim();
    const query = `${cleanTrack} ${cleanArtist}`;
    
    console.log('Searching Apple iTunes for:', query);
    
    // iTunes Search API - public, no authentication needed
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=5&media=music`;
    
    const response = await fetch(url);
    if (!response.ok) {
      console.error('iTunes API error:', response.status);
      return null;
    }
    
    const data = await response.json();
    console.log('iTunes search results:', data.resultCount, 'songs found');
    
    if (data.resultCount > 0) {
      // Find the best match by comparing artist names
      let bestMatch = data.results[0];
      
      for (const result of data.results) {
        if (result.artistName && result.artistName.toLowerCase().includes(cleanArtist.toLowerCase())) {
          bestMatch = result;
          break;
        }
      }
      
      const previewUrl = bestMatch.previewUrl;
      console.log('Found Apple preview:', previewUrl ? 'YES' : 'NO');
      
      return previewUrl || null;
    }
    
    return null;
  } catch (error) {
    console.error('Error searching Apple iTunes:', error);
    return null;
  }
}

// YouTube Data API integration (fallback)
async function searchYouTubeVideo(trackName: string, artistName: string): Promise<string | null> {
  try {
    // Clean and format search terms
    const cleanTrack = trackName.replace(/\([^)]*\)/g, '').trim();
    const cleanArtist = artistName.replace(/\([^)]*\)/g, '').trim();
    const query = `${cleanTrack} ${cleanArtist} official audio`;
    
    console.log('Searching YouTube for:', query);
    
    // Use YouTube Data API (you'll need to set up an API key)
    // For now, we'll use a mock approach that could be extended
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    
    // In a real implementation, you would use YouTube Data API v3:
    // const apiKey = 'YOUR_YOUTUBE_API_KEY';
    // const apiUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&q=${encodeURIComponent(query)}&type=video&key=${apiKey}&maxResults=1`;
    
    console.log('YouTube search would use query:', query);
    console.log('Note: YouTube Data API key needed for actual implementation');
    
    // For demo purposes, return a placeholder
    return null;
  } catch (error) {
    console.error('Error searching YouTube:', error);
    return null;
  }
}

async function getAppleMusicPreviewForTrack(trackName: string, artistName: string): Promise<string | null> {
  const cacheKey = `${trackName.toLowerCase()}-${artistName.toLowerCase()}-apple`;
  
  if (appleMusicCache.has(cacheKey)) {
    return appleMusicCache.get(cacheKey) || null;
  }
  
  const promise = searchAppleMusicPreview(trackName, artistName);
  appleMusicCache.set(cacheKey, promise);
  return promise;
}

async function getYouTubePreviewForTrack(trackName: string, artistName: string): Promise<string | null> {
  const cacheKey = `${trackName.toLowerCase()}-${artistName.toLowerCase()}-youtube`;
  
  if (youtubeCache.has(cacheKey)) {
    return youtubeCache.get(cacheKey) || null;
  }
  
  const promise = searchYouTubeVideo(trackName, artistName);
  youtubeCache.set(cacheKey, promise);
  return promise;
}

async function getMusicBrainzPreviewForTrack(trackName: string, artistName: string): Promise<string | null> {
  const cacheKey = `${trackName.toLowerCase()}-${artistName.toLowerCase()}`;
  
  if (musicBrainzCache.has(cacheKey)) {
    return musicBrainzCache.get(cacheKey) || null;
  }
  
  const promise = (async () => {
    const recording = await searchMusicBrainzRecording(trackName, artistName);
    if (recording) {
      return await getMusicBrainzPreviewUrl(recording.id);
    }
    return null;
  })();
  
  musicBrainzCache.set(cacheKey, promise);
  return promise;
}

// Audio preview management
function playAudioPreview(previewUrl: string, delay: number = 500) {
  // Clear any existing timeout
  if (audioTimeout) {
    clearTimeout(audioTimeout);
    audioTimeout = null;
  }
  
  // Stop any currently playing audio
  stopAudioPreview();
  
  if (!previewUrl) {
    // No preview available - show visual feedback only
    return;
  }
  
  // Handle YouTube URLs by converting to audio preview
  let audioUrl = previewUrl;
  if (previewUrl.includes('youtube.com') || previewUrl.includes('youtu.be')) {
    // For YouTube, we'll try to use a YouTube audio proxy or suggest opening the video
    console.log('YouTube URL detected, attempting to extract audio:', previewUrl);
    
    // Try to use a YouTube audio proxy service (note: this may not work due to CORS)
    const videoId = extractYouTubeVideoId(previewUrl);
    if (videoId) {
      // This is a fallback approach - in production you'd want a proper YouTube audio extraction service
      audioUrl = `https://www.youtube.com/watch?v=${videoId}`;
      console.log('YouTube video ID:', videoId, '- will open video instead of audio preview');
      
      // For now, we'll just show that we found it but can't play it directly
      return;
    }
  }
  
  // Set timeout to play audio after delay
  audioTimeout = setTimeout(() => {
    try {
      currentAudio = new Audio(audioUrl);
      currentAudio.addEventListener('ended', () => {
        isAudioPlaying = false;
        currentAudio = null;
      });
      currentAudio.addEventListener('error', (e) => {
        console.error('Audio preview error:', e);
        isAudioPlaying = false;
        currentAudio = null;
      });
      
      currentAudio.play().then(() => {
        isAudioPlaying = true;
      }).catch(error => {
        console.error('Failed to play audio preview:', error);
        isAudioPlaying = false;
        currentAudio = null;
      });
    } catch (error) {
      console.error('Error creating audio preview:', error);
    }
  }, delay);
}

// Extract YouTube video ID from URL
function extractYouTubeVideoId(url: string): string | null {
  const regex = /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([^&\n?#]+)/;
  const match = url.match(regex);
  return match ? match[1] : null;
}

function stopAudioPreview() {
  if (audioTimeout) {
    clearTimeout(audioTimeout);
    audioTimeout = null;
  }
  
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.src = '';
    currentAudio = null;
  }
  
  isAudioPlaying = false;
}

// Get preview URL based on view type and data
async function getPreviewUrl(d: any): Promise<string | null> {
  let spotifyPreview: string | null = null;
  let trackName: string | null = null;
  let artistName: string | null = null;
  
  if (currentView === 'songs') {
    // For songs, use the preview URL directly
    spotifyPreview = d.preview_url || null;
    trackName = d.name;
    artistName = d.artists?.[0]?.name || 'Unknown Artist';
  } else if (currentView === 'artists') {
    // For artists, find their top track from globalTopTracks
    if (globalTopTracks && globalTopTracks.items) {
      const artistTopTrack = globalTopTracks.items.find((track: any) => 
        track.artists && track.artists.some((artist: any) => artist.id === d.id)
      );
      spotifyPreview = artistTopTrack?.preview_url || null;
      trackName = artistTopTrack?.name || null;
      artistName = d.name;
    }
  } else if (currentView === 'genres') {
    // For genres, find the top artist for this genre, then their top track
    const genreArtists = getArtistsForGenre(d.genre, globalEnrichedTopArtists);
    if (genreArtists.length > 0 && globalTopTracks && globalTopTracks.items) {
      const topArtist = genreArtists[0];
      const artistTopTrack = globalTopTracks.items.find((track: any) => 
        track.artists && track.artists.some((artist: any) => artist.id === topArtist.id)
      );
      spotifyPreview = artistTopTrack?.preview_url || null;
      trackName = artistTopTrack?.name || null;
      artistName = topArtist.name;
    }
  }
  
  // If Spotify preview is available, use it
  if (spotifyPreview) {
    return spotifyPreview;
  }
  
  // Otherwise, try Apple Music first (best option), then MusicBrainz, then YouTube
  if (trackName && artistName) {
    try {
      // Try Apple Music iTunes API first - most reliable
      console.log('Trying Apple Music iTunes API first');
      const applePreview = await getAppleMusicPreviewForTrack(trackName, artistName);
      if (applePreview) {
        console.log('Found Apple Music preview!');
        return applePreview;
      }
      
      // Fallback to MusicBrainz
      console.log('Apple Music had no preview, trying MusicBrainz');
      const musicBrainzPreview = await getMusicBrainzPreviewForTrack(trackName, artistName);
      if (musicBrainzPreview) {
        console.log('Found MusicBrainz preview!');
        return musicBrainzPreview;
      }
      
      // Final fallback to YouTube
      console.log('MusicBrainz had no relations, trying YouTube fallback');
      const youtubePreview = await getYouTubePreviewForTrack(trackName, artistName);
      return youtubePreview;
    } catch (error) {
      console.error('Error getting audio preview:', error);
    }
  }
  
  return null;
}

// Add visual feedback for audio playing
function addAudioVisualFeedback(element: any) {
  if (isAudioPlaying) {
    d3.select(element).classed('audio-playing', true);
  }
}

function removeAudioVisualFeedback(element: any) {
  d3.select(element).classed('audio-playing', false);
}

// --- Profile Page Functions ---

// Widget drag and drop functionality
let draggedWidget: HTMLElement | null = null;
let draggedMainWidget: HTMLElement | null = null;

function initializeWidgetDragAndDrop() {
  // Initialize main widgets (top level)
  const mainWidgets = document.querySelectorAll('.main-widget');
  const mainContainer = document.getElementById('mainWidgetsContainer');
  
  if (mainContainer) {
    // Load saved main widget order
    loadMainWidgetOrder();
    
    mainWidgets.forEach(widget => {
      widget.addEventListener('dragstart', handleMainDragStart as EventListener);
      widget.addEventListener('dragend', handleMainDragEnd as EventListener);
      widget.addEventListener('dragover', handleMainDragOver as EventListener);
      widget.addEventListener('drop', handleMainDrop as EventListener);
      widget.addEventListener('dragenter', handleMainDragEnter as EventListener);
      widget.addEventListener('dragleave', handleMainDragLeave as EventListener);
      
      // Touch events for mobile
      widget.addEventListener('touchstart', handleMainTouchStart as EventListener, {passive: false});
      widget.addEventListener('touchmove', handleMainTouchMove as EventListener, {passive: false});
      widget.addEventListener('touchend', handleMainTouchEnd as EventListener);
    });
  }
  
  // Initialize nested widgets (inside buttons section)
  const nestedWidgets = document.querySelectorAll('.widget');
  const nestedContainer = document.getElementById('widgetsContainer');
  
  if (nestedContainer) {
    // Load saved nested widget order
    loadWidgetOrder();
    
    nestedWidgets.forEach(widget => {
      widget.addEventListener('dragstart', handleDragStart as EventListener);
      widget.addEventListener('dragend', handleDragEnd as EventListener);
      widget.addEventListener('dragover', handleDragOver as EventListener);
      widget.addEventListener('drop', handleDrop as EventListener);
      widget.addEventListener('dragenter', handleDragEnter as EventListener);
      widget.addEventListener('dragleave', handleDragLeave as EventListener);
      
      // Touch events for mobile
      widget.addEventListener('touchstart', handleTouchStart as EventListener, {passive: false});
      widget.addEventListener('touchmove', handleTouchMove as EventListener, {passive: false});
      widget.addEventListener('touchend', handleTouchEnd as EventListener);
    });
  }
}

function handleDragStart(e: Event) {
  const dragEvent = e as DragEvent;
  draggedWidget = dragEvent.currentTarget as HTMLElement;
  draggedWidget.classList.add('dragging');
  if (dragEvent.dataTransfer) {
    dragEvent.dataTransfer.effectAllowed = 'move';
    dragEvent.dataTransfer.setData('text/html', draggedWidget.innerHTML);
  }
}

function handleDragEnd(e: Event) {
  const widget = e.currentTarget as HTMLElement;
  widget.classList.remove('dragging');
  
  // Remove all drag-over classes
  document.querySelectorAll('.widget').forEach(w => {
    w.classList.remove('drag-over');
  });
  
  draggedWidget = null;
  
  // Save the new order
  saveWidgetOrder();
}

function handleDragOver(e: Event) {
  e.preventDefault();
  const dragEvent = e as DragEvent;
  if (dragEvent.dataTransfer) {
    dragEvent.dataTransfer.dropEffect = 'move';
  }
  
  const widget = e.currentTarget as HTMLElement;
  if (draggedWidget && draggedWidget !== widget) {
    const container = document.getElementById('widgetsContainer');
    const allWidgets = Array.from(container!.querySelectorAll('.widget'));
    const draggedIndex = allWidgets.indexOf(draggedWidget);
    const targetIndex = allWidgets.indexOf(widget);
    
    if (draggedIndex < targetIndex) {
      widget.parentNode!.insertBefore(draggedWidget, widget.nextSibling);
    } else {
      widget.parentNode!.insertBefore(draggedWidget, widget);
    }
  }
}

function handleDragEnter(e: Event) {
  const widget = e.currentTarget as HTMLElement;
  if (draggedWidget && draggedWidget !== widget) {
    widget.classList.add('drag-over');
  }
}

function handleDragLeave(e: Event) {
  const widget = e.currentTarget as HTMLElement;
  widget.classList.remove('drag-over');
}

function handleDrop(e: Event) {
  e.preventDefault();
  const widget = e.currentTarget as HTMLElement;
  widget.classList.remove('drag-over');
}

// Touch events for mobile support
let touchItem: HTMLElement | null = null;
let touchOffset = {x: 0, y: 0};
let touchClone: HTMLElement | null = null;

function handleTouchStart(e: Event) {
  const touchEvent = e as TouchEvent;
  touchItem = touchEvent.currentTarget as HTMLElement;
  const touch = touchEvent.touches[0];
  const rect = touchItem.getBoundingClientRect();
  
  touchOffset.x = touch.clientX - rect.left;
  touchOffset.y = touch.clientY - rect.top;
  
  // Create a clone for visual feedback
  touchClone = touchItem.cloneNode(true) as HTMLElement;
  touchClone.style.position = 'fixed';
  touchClone.style.zIndex = '1000';
  touchClone.style.opacity = '0.8';
  touchClone.style.pointerEvents = 'none';
  touchClone.style.transform = 'scale(1.05)';
  touchClone.style.boxShadow = '0 10px 30px rgba(0,0,0,0.3)';
  touchClone.style.left = `${touch.clientX - touchOffset.x}px`;
  touchClone.style.top = `${touch.clientY - touchOffset.y}px`;
  touchClone.classList.add('touch-dragging');
  
  document.body.appendChild(touchClone);
  touchItem.classList.add('dragging');
  e.preventDefault();
}

function handleTouchMove(e: Event) {
  const touchEvent = e as TouchEvent;
  if (!touchClone || !touchItem) return;
  
  const touch = touchEvent.touches[0];
  touchClone.style.left = `${touch.clientX - touchOffset.x}px`;
  touchClone.style.top = `${touch.clientY - touchOffset.y}px`;
  
  // Find the element under the touch
  const elementBelow = document.elementFromPoint(touch.clientX, touch.clientY);
  const droppableBelow = elementBelow?.closest('.widget');
  
  if (droppableBelow && droppableBelow !== touchItem) {
    const container = document.getElementById('widgetsContainer');
    const allWidgets = Array.from(container!.querySelectorAll('.widget'));
    const draggedIndex = allWidgets.indexOf(touchItem);
    const targetIndex = allWidgets.indexOf(droppableBelow as HTMLElement);
    
    if (draggedIndex < targetIndex) {
      droppableBelow.parentNode!.insertBefore(touchItem, droppableBelow.nextSibling);
    } else {
      droppableBelow.parentNode!.insertBefore(touchItem, droppableBelow);
    }
  }
  
  e.preventDefault();
}

function handleTouchEnd() {
  if (touchClone) {
    touchClone.remove();
    touchClone = null;
  }
  
  if (touchItem) {
    touchItem.classList.remove('dragging');
    touchItem = null;
  }
  
  saveWidgetOrder();
}

function saveWidgetOrder() {
  const container = document.getElementById('widgetsContainer');
  if (!container) return;
  
  const widgets = Array.from(container.querySelectorAll('.widget'));
  const widgetOrder = widgets.map(widget => widget.getAttribute('data-widget-id'));
  localStorage.setItem('widgetOrder', JSON.stringify(widgetOrder));
}

function loadWidgetOrder() {
  const savedOrder = localStorage.getItem('widgetOrder');
  if (!savedOrder) return;
  
  try {
    const widgetOrder = JSON.parse(savedOrder);
    const container = document.getElementById('widgetsContainer');
    if (!container) return;
    
    const widgets = Array.from(container.querySelectorAll('.widget'));
    const sortedWidgets = [...widgets].sort((a, b) => {
      const aId = a.getAttribute('data-widget-id');
      const bId = b.getAttribute('data-widget-id');
      return widgetOrder.indexOf(aId) - widgetOrder.indexOf(bId);
    });
    
    // Reorder the DOM
    sortedWidgets.forEach(widget => {
      container.appendChild(widget);
    });
  } catch (error) {
    console.error('Error loading widget order:', error);
  }
}

// Main widget drag and drop functions
function handleMainDragStart(e: Event) {
  const dragEvent = e as DragEvent;
  draggedMainWidget = dragEvent.currentTarget as HTMLElement;
  draggedMainWidget.classList.add('dragging');
  if (dragEvent.dataTransfer) {
    dragEvent.dataTransfer.effectAllowed = 'move';
    dragEvent.dataTransfer.setData('text/html', draggedMainWidget.innerHTML);
  }
}

function handleMainDragEnd(e: Event) {
  const widget = e.currentTarget as HTMLElement;
  widget.classList.remove('dragging');
  
  // Remove all drag-over classes
  document.querySelectorAll('.main-widget').forEach(w => {
    w.classList.remove('drag-over');
  });
  
  draggedMainWidget = null;
  
  // Save the new order
  saveMainWidgetOrder();
}

function handleMainDragOver(e: Event) {
  e.preventDefault();
  const dragEvent = e as DragEvent;
  if (dragEvent.dataTransfer) {
    dragEvent.dataTransfer.dropEffect = 'move';
  }
  
  const widget = e.currentTarget as HTMLElement;
  if (draggedMainWidget && draggedMainWidget !== widget) {
    const container = document.getElementById('mainWidgetsContainer');
    const allWidgets = Array.from(container!.querySelectorAll('.main-widget'));
    const draggedIndex = allWidgets.indexOf(draggedMainWidget);
    const targetIndex = allWidgets.indexOf(widget);
    
    if (draggedIndex < targetIndex) {
      widget.parentNode!.insertBefore(draggedMainWidget, widget.nextSibling);
    } else {
      widget.parentNode!.insertBefore(draggedMainWidget, widget);
    }
  }
}

function handleMainDragEnter(e: Event) {
  const widget = e.currentTarget as HTMLElement;
  if (draggedMainWidget && draggedMainWidget !== widget) {
    widget.classList.add('drag-over');
  }
}

function handleMainDragLeave(e: Event) {
  const widget = e.currentTarget as HTMLElement;
  widget.classList.remove('drag-over');
}

function handleMainDrop(e: Event) {
  e.preventDefault();
  const widget = e.currentTarget as HTMLElement;
  widget.classList.remove('drag-over');
}

// Main widget touch events
let mainTouchItem: HTMLElement | null = null;
let mainTouchOffset = {x: 0, y: 0};
let mainTouchClone: HTMLElement | null = null;

function handleMainTouchStart(e: Event) {
  const touchEvent = e as TouchEvent;
  mainTouchItem = touchEvent.currentTarget as HTMLElement;
  const touch = touchEvent.touches[0];
  const rect = mainTouchItem.getBoundingClientRect();
  
  mainTouchOffset.x = touch.clientX - rect.left;
  mainTouchOffset.y = touch.clientY - rect.top;
  
  // Create a clone for visual feedback
  mainTouchClone = mainTouchItem.cloneNode(true) as HTMLElement;
  mainTouchClone.style.position = 'fixed';
  mainTouchClone.style.zIndex = '1000';
  mainTouchClone.style.opacity = '0.8';
  mainTouchClone.style.pointerEvents = 'none';
  mainTouchClone.style.transform = 'scale(1.05)';
  mainTouchClone.style.boxShadow = '0 10px 30px rgba(0,0,0,0.3)';
  mainTouchClone.style.left = `${touch.clientX - mainTouchOffset.x}px`;
  mainTouchClone.style.top = `${touch.clientY - mainTouchOffset.y}px`;
  mainTouchClone.classList.add('touch-dragging');
  
  document.body.appendChild(mainTouchClone);
  mainTouchItem.classList.add('dragging');
  e.preventDefault();
}

function handleMainTouchMove(e: Event) {
  const touchEvent = e as TouchEvent;
  if (!mainTouchClone || !mainTouchItem) return;
  
  const touch = touchEvent.touches[0];
  mainTouchClone.style.left = `${touch.clientX - mainTouchOffset.x}px`;
  mainTouchClone.style.top = `${touch.clientY - mainTouchOffset.y}px`;
  
  // Find the element under the touch
  const elementBelow = document.elementFromPoint(touch.clientX, touch.clientY);
  const droppableBelow = elementBelow?.closest('.main-widget');
  
  if (droppableBelow && droppableBelow !== mainTouchItem) {
    const container = document.getElementById('mainWidgetsContainer');
    const allWidgets = Array.from(container!.querySelectorAll('.main-widget'));
    const draggedIndex = allWidgets.indexOf(mainTouchItem);
    const targetIndex = allWidgets.indexOf(droppableBelow as HTMLElement);
    
    if (draggedIndex < targetIndex) {
      droppableBelow.parentNode!.insertBefore(mainTouchItem, droppableBelow.nextSibling);
    } else {
      droppableBelow.parentNode!.insertBefore(mainTouchItem, droppableBelow);
    }
  }
  
  e.preventDefault();
}

function handleMainTouchEnd() {
  if (mainTouchClone) {
    mainTouchClone.remove();
    mainTouchClone = null;
  }
  
  if (mainTouchItem) {
    mainTouchItem.classList.remove('dragging');
    mainTouchItem = null;
  }
  
  saveMainWidgetOrder();
}

function saveMainWidgetOrder() {
  const container = document.getElementById('mainWidgetsContainer');
  if (!container) return;
  
  const widgets = Array.from(container.querySelectorAll('.main-widget'));
  const widgetOrder = widgets.map(widget => widget.getAttribute('data-widget-id'));
  localStorage.setItem('mainWidgetOrder', JSON.stringify(widgetOrder));
}

function loadMainWidgetOrder() {
  const savedOrder = localStorage.getItem('mainWidgetOrder');
  if (!savedOrder) return;
  
  try {
    const widgetOrder = JSON.parse(savedOrder);
    const container = document.getElementById('mainWidgetsContainer');
    if (!container) return;
    
    const widgets = Array.from(container.querySelectorAll('.main-widget'));
    const sortedWidgets = [...widgets].sort((a, b) => {
      const aId = a.getAttribute('data-widget-id');
      const bId = b.getAttribute('data-widget-id');
      return widgetOrder.indexOf(aId) - widgetOrder.indexOf(bId);
    });
    
    // Reorder the DOM
    sortedWidgets.forEach(widget => {
      container.appendChild(widget);
    });
  } catch (error) {
    console.error('Error loading main widget order:', error);
  }
}

// Add CSS styles for text hover and widget dragging
const style = document.createElement('style');
style.textContent = `
  .genre-label {
    transition: fill 0.2s ease;
  }
  .genre-label:hover {
    fill: #F59E0B !important;
    cursor: pointer !important;
  }
  
  /* Main widget drag and drop styles */
  .main-widget {
    position: relative;
    user-select: none;
    transition: transform 0.2s ease, box-shadow 0.2s ease;
    border: 2px solid transparent;
  }
  
  .main-widget.dragging {
    opacity: 0.6;
    transform: scale(0.98);
    cursor: grabbing !important;
    border-color: #3b82f6;
  }
  
  .main-widget.drag-over {
    transform: scale(1.03);
    box-shadow: 0 0 30px rgba(59, 130, 246, 0.6);
    border: 2px dashed #3b82f6;
  }
  
  /* Widget drag and drop styles */
  .widget {
    position: relative;
    user-select: none;
    transition: transform 0.2s ease, box-shadow 0.2s ease;
  }
  
  .widget.dragging {
    opacity: 0.5;
    transform: scale(0.95);
    cursor: grabbing !important;
  }
  
  .widget.drag-over {
    transform: scale(1.02);
    box-shadow: 0 0 20px rgba(59, 130, 246, 0.5);
    border: 2px dashed #3b82f6;
  }
  
  .drag-handle {
    cursor: grab;
  }
  
  .drag-handle:active {
    cursor: grabbing;
  }
  
  .drag-icon {
    opacity: 0.6;
    transition: opacity 0.2s ease;
  }
  
  .widget:hover .drag-icon,
  .main-widget:hover .drag-icon {
    opacity: 1;
  }
  
  .touch-dragging {
    pointer-events: none;
  }
  
  /* iPhone-style widget animations */
  .widget:hover {
    transform: scale(1.05);
    box-shadow: 0 8px 25px rgba(0, 0, 0, 0.3);
  }
  
  .main-widget:hover {
    transform: scale(1.03);
    box-shadow: 0 12px 35px rgba(0, 0, 0, 0.4);
  }
  
  /* Audio preview visual feedback */
  .audio-playing {
    animation: audioPulse 1.5s ease-in-out infinite;
    filter: brightness(1.2);
  }
  
  @keyframes audioPulse {
    0%, 100% { 
      transform: scale(1);
      filter: brightness(1.2) drop-shadow(0 0 10px rgba(59, 130, 246, 0.8));
    }
    50% { 
      transform: scale(1.05);
      filter: brightness(1.4) drop-shadow(0 0 20px rgba(59, 130, 246, 1));
    }
  }
  
  .audio-playing circle {
    stroke: #3b82f6;
    stroke-width: 3;
    filter: drop-shadow(0 0 8px rgba(59, 130, 246, 0.8));
  }
  
  .audio-playing text {
    fill: #3b82f6;
    font-weight: bold;
    text-shadow: 0 0 10px rgba(59, 130, 246, 0.8);
  }
`;
document.head.appendChild(style);

function showVisualizationSnapshot() {
  const visualizationSnapshot = document.getElementById('visualizationSnapshot');
  const islandCanvas = document.getElementById('islandCanvas') as HTMLCanvasElement;
  
  if (!visualizationSnapshot || !islandCanvas) return;
  
  // Set up canvas
  const ctx = islandCanvas.getContext('2d');
  if (!ctx) return;
  
  // Set canvas size
  islandCanvas.width = islandCanvas.offsetWidth;
  islandCanvas.height = islandCanvas.offsetHeight;
  
  // Clear canvas
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, islandCanvas.width, islandCanvas.height);
  
  // Draw a simplified version of the music visualization
  if (globalEnrichedTopArtists.length > 0) {
    // Create a simple force simulation visualization
    const nodes = globalEnrichedTopArtists.slice(0, 20).map((artist) => ({
      id: artist.id,
      name: artist.name,
      x: Math.random() * islandCanvas.width,
      y: Math.random() * islandCanvas.height,
      vx: 0,
      vy: 0,
      radius: 5 + Math.random() * 10
    }));
    
    // Simple physics simulation
    for (let iter = 0; iter < 50; iter++) {
      nodes.forEach(node => {
        // Apply small random forces
        node.vx += (Math.random() - 0.5) * 0.5;
        node.vy += (Math.random() - 0.5) * 0.5;
        
        // Apply damping
        node.vx *= 0.9;
        node.vy *= 0.9;
        
        // Update position
        node.x += node.vx;
        node.y += node.vy;
        
        // Keep within bounds
        if (node.x < node.radius) node.x = node.radius;
        if (node.x > islandCanvas.width - node.radius) node.x = islandCanvas.width - node.radius;
        if (node.y < node.radius) node.y = node.radius;
        if (node.y > islandCanvas.height - node.radius) node.y = islandCanvas.height - node.radius;
      });
      
      // Simple repulsion between nodes
      nodes.forEach((node1, i) => {
        nodes.forEach((node2, j) => {
          if (i !== j) {
            const dx = node2.x - node1.x;
            const dy = node2.y - node1.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist < 50 && dist > 0) {
              const force = 1 / dist;
              node1.vx -= dx * force * 0.5;
              node1.vy -= dy * force * 0.5;
            }
          }
        });
      });
    }
    
    // Draw the nodes
    nodes.forEach(node => {
      // Draw connections to nearby nodes
      nodes.forEach(other => {
        if (node !== other) {
          const dx = other.x - node.x;
          const dy = other.y - node.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < 80) {
            ctx.strokeStyle = `rgba(255, 255, 255, ${0.2 * (1 - dist / 80)})`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(node.x, node.y);
            ctx.lineTo(other.x, other.y);
            ctx.stroke();
          }
        }
      });
      
      // Draw white node
      ctx.fillStyle = 'white';
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
      ctx.fill();
      
      // Draw label for larger nodes
      if (node.radius > 8) {
        ctx.fillStyle = 'white';
        ctx.font = '8px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(node.name.substring(0, 10) + (node.name.length > 10 ? '...' : ''), node.x, node.y - node.radius - 2);
      }
    });
  } else {
    // Fallback message if no data
    ctx.fillStyle = 'white';
    ctx.font = '16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('No visualization data available', islandCanvas.width / 2, islandCanvas.height / 2);
  }
}

async function populateProfilePage() {
  console.log("Populating profile page...");
  if (!globalProfile) {
    console.log("No globalProfile found for profile page");
    return;
  }

  // Profile avatar
  const profileAvatar = document.getElementById('profilePageAvatar');
  if (profileAvatar) {
    profileAvatar.innerHTML = '';
    if (globalProfile.images[0]) {
      const avatarImg = new Image(128, 128);
      avatarImg.src = globalProfile.images[0].url;
      avatarImg.className = 'w-full h-full object-cover';
      profileAvatar.appendChild(avatarImg);
    }
  }

  // Profile display name
  const displayNameElement = document.getElementById('profilePageDisplayName');
  if (displayNameElement) {
    displayNameElement.innerText = globalProfile.display_name;
  }
  
  // Fetch and display currently playing track and weekly top data
  try {
    const accessToken = await getValidToken();
    const currentlyPlaying = await fetchCurrentlyPlaying(accessToken);
    const currentlyListeningElement = document.getElementById('profilePageCurrentlyListening');
    
    if (currentlyListeningElement) {
      if (currentlyPlaying && currentlyPlaying.item) {
        const track = currentlyPlaying.item;
        const artists = track.artists.map((a: any) => a.name).join(', ');
        currentlyListeningElement.innerText = `${artists} - ${track.name}`;
      } else {
        currentlyListeningElement.innerText = 'Nothing currently playing';
      }
    }
    
    // Fetch and display weekly top artist and song
    const weeklyData = await fetchWeeklyTopData(accessToken);
    const weeklyArtistElement = document.getElementById('weeklyTopArtist');
    const weeklySongElement = document.getElementById('weeklyTopSong');
    
    if (weeklyArtistElement) {
      if (weeklyData.artist) {
        weeklyArtistElement.innerText = weeklyData.artist.name;
      } else {
        weeklyArtistElement.innerText = 'No data available';
      }
    }
    
    if (weeklySongElement) {
      if (weeklyData.song) {
        const artists = weeklyData.song.artists.map((a: any) => a.name).join(', ');
        weeklySongElement.innerText = `${artists} - ${weeklyData.song.name}`;
      } else {
        weeklySongElement.innerText = 'No data available';
      }
    }
  } catch (error) {
    console.error("Error fetching currently playing or weekly data:", error);
    const currentlyListeningElement = document.getElementById('profilePageCurrentlyListening');
    if (currentlyListeningElement) {
      currentlyListeningElement.innerText = 'Unable to fetch currently playing';
    }
    
    const weeklyArtistElement = document.getElementById('weeklyTopArtist');
    const weeklySongElement = document.getElementById('weeklyTopSong');
    if (weeklyArtistElement) weeklyArtistElement.innerText = 'Unable to fetch data';
    if (weeklySongElement) weeklySongElement.innerText = 'Unable to fetch data';
  }
  
  // Bio (placeholder)
  const bio = document.getElementById('profilePageBio');
  if (bio) {
    bio.innerText = 'music lover and playlist curator';
  }
  
  // Genres from top artists
  const genresContainer = document.getElementById('profilePageGenres');
  if (genresContainer) {
    genresContainer.innerHTML = '';
    const allGenres = new Set<string>();
    globalEnrichedTopArtists.forEach(artist => {
      if (artist.genres) {
        artist.genres.forEach((genre: string) => allGenres.add(genre));
      }
    });
    Array.from(allGenres).slice(0, 5).forEach(genre => {
      const genreTag = document.createElement('span');
      genreTag.className = 'bg-blue-500 text-black text-xs px-2 py-1 rounded';
      genreTag.innerText = genre;
      genresContainer.appendChild(genreTag);
    });
  }
  
  // User stats
  const userDays = document.getElementById('profilePageUserDays');
  if (userDays) {
    const days = Math.floor(Math.random() * 365) + 1;
    userDays.innerText = `hum.fm user for ${days} days`;
  }

  // Top artists grid with background images
  const topArtists = [
    { rank: '#1', artist: globalEnrichedTopArtists[0] },
    { rank: '#2', artist: globalEnrichedTopArtists[1] },
    { rank: '#3', artist: globalEnrichedTopArtists[2] }
  ];

  topArtists.forEach((item, index) => {
    const artistElement = document.getElementById(`topArtist${index + 1}`);
    if (artistElement && item.artist) {
      const bgDiv = artistElement.querySelector('.absolute.inset-0.bg-cover') as HTMLElement;
      const nameDiv = artistElement.querySelector('.text-sm.text-white');
      
      if (bgDiv && item.artist.images && item.artist.images[0]) {
        bgDiv.style.backgroundImage = `url(${item.artist.images[0].url})`;
      }
      
      if (nameDiv && item.artist.name) {
        nameDiv.textContent = item.artist.name;
      }
    }
  });
  
  // Last concerts (placeholder)
  const lastConcerts = document.getElementById('profilePageLastConcerts');
  if (lastConcerts) {
    lastConcerts.innerHTML = `
      <div>flipturn - Austin, TX</div>
      <div>spacey jane - Dallas, TX</div>
    `;
  }

  // Popular favs (placeholder)
  const popularFavs = document.getElementById('profilePagePopularFavs');
  if (popularFavs) {
    popularFavs.innerHTML = `
      <div>flipturn - 12.3k fans</div>
      <div>backseat buggy - 8.7k fans</div>
    `;
  }

  // Island stats (placeholder)
  const islandStats = document.getElementById('profilePageIslandStats');
  if (islandStats) {
    islandStats.innerHTML = `
      <div>island rank: #42</div>
      <div>island points: 2,847</div>
    `;
  }

  // Most unique (placeholder)
  const mostUnique = document.getElementById('profilePageMostUnique');
  if (mostUnique) {
    mostUnique.innerHTML = `
      <div>indie folk - 94% unique</div>
      <div>beach rock - 87% unique</div>
    `;
  }

  // Pinned songs (using top tracks)
  const pinnedSongs = document.getElementById('profilePagePinnedSongs');
  if (pinnedSongs) {
    pinnedSongs.innerHTML = '';
    globalTopTracks.items?.slice(0, 3).forEach((track: any) => {
      const songDiv = document.createElement('div');
      songDiv.className = 'flex justify-between';
      songDiv.innerHTML = `
        <span>${track.name}</span>
        <span class="text-gray-400">${track.artists[0]?.name}</span>
      `;
      pinnedSongs.appendChild(songDiv);
    });
  }

  // Pinned artists (using top artists)
  const pinnedArtists = document.getElementById('profilePagePinnedArtists');
  if (pinnedArtists) {
    pinnedArtists.innerHTML = '';
    globalEnrichedTopArtists.slice(0, 3).forEach((artist: any, index: number) => {
      const artistDiv = document.createElement('div');
      artistDiv.className = 'flex justify-between';
      artistDiv.innerHTML = `
        <span>${artist.name}</span>
        <span class="text-gray-400">#${index + 1}</span>
      `;
      pinnedArtists.appendChild(artistDiv);
    });
  }

  // Top tracks
  const topTracks = document.getElementById('profilePageTopTracks');
  if (topTracks) {
    topTracks.innerHTML = '';
    globalTopTracks.items?.slice(0, 6).forEach((track: any) => {
      const trackDiv = document.createElement('div');
      trackDiv.className = 'flex justify-between';
      trackDiv.innerHTML = `
        <span>${track.name}</span>
        <span class="text-gray-400">${track.artists[0]?.name}</span>
      `;
      topTracks.appendChild(trackDiv);
    });
  }
}

// --- Profile Modal Functions (legacy) ---

function openProfileModal() {
  console.log("openProfileModal called!");
  if (!globalProfile) {
    console.log("No globalProfile found");
    return;
  }

  const modal = document.getElementById('profileModal')!;
  console.log("Modal element:", modal);
  
  // Header info
  document.getElementById('modalProfileName')!.innerText = globalProfile.display_name;
  document.getElementById('modalCurrentSong')!.innerText = 'under them neons'; // Placeholder
  
  // Profile avatar
  const profileAvatar = document.getElementById('modalProfileAvatar')!;
  profileAvatar.innerHTML = '';
  if (globalProfile.images[0]) {
    const avatarImg = new Image(128, 128);
    avatarImg.src = globalProfile.images[0].url;
    avatarImg.className = 'w-full h-full object-cover';
    profileAvatar.appendChild(avatarImg);
  }
  
  // Currently listening (placeholder - would need current playback API)
  document.getElementById('modalCurrentlyListening')!.innerText = 'flatland cavalry - missing you';
  
  // Bio (placeholder - would need additional API or user input)
  document.getElementById('modalBio')!.innerText = 'music lover and playlist curator';
  
  // Genres from top artists
  const genresContainer = document.getElementById('modalGenres')!;
  genresContainer.innerHTML = '';
  const allGenres = new Set<string>();
  globalEnrichedTopArtists.forEach(artist => {
    if (artist.genres) {
      artist.genres.forEach((genre: string) => allGenres.add(genre));
    }
  });
  Array.from(allGenres).slice(0, 5).forEach(genre => {
    const genreTag = document.createElement('span');
    genreTag.className = 'bg-red-500 text-black text-xs px-2 py-1 rounded';
    genreTag.innerText = genre;
    genresContainer.appendChild(genreTag);
  });
  
  // Tour info (placeholder)
  document.getElementById('modalTourInfo')!.innerText = 'next show: local venue, 8:00 PM';
  
  // User stats
  const userDays = Math.floor(Math.random() * 365) + 1; // Placeholder
  document.getElementById('modalUserDays')!.innerText = `hum.fm user for ${userDays} days`;
  
  // Top listeners (placeholder data)
  const topListenersContainer = document.getElementById('modalTopListeners')!;
  topListenersContainer.innerHTML = '';
  const mockListeners = [
    { name: 'musiclover123', minutes: '3.4k' },
    { name: 'playlistmaster', minutes: '3.2k' },
    { name: 'audiophile', minutes: '2.5k' }
  ];
  mockListeners.forEach((listener, index) => {
    const listenerDiv = document.createElement('div');
    listenerDiv.className = 'flex justify-between items-center';
    listenerDiv.innerHTML = `
      <span>${index + 1}. ${listener.name}</span>
      <span class="text-gray-400">${listener.minutes} mins. listened</span>
    `;
    topListenersContainer.appendChild(listenerDiv);
  });
  
  // Latest demos (using top tracks as demos)
  const demosContainer = document.getElementById('modalLatestDemos')!;
  demosContainer.innerHTML = '';
  globalTopTracks.items?.slice(0, 3).forEach((track: any, index: number) => {
    const demoDiv = document.createElement('div');
    demoDiv.className = 'flex justify-between items-center';
    const duration = `${Math.floor(Math.random() * 4) + 1}:${String(Math.floor(Math.random() * 60)).padStart(2, '0')}`;
    demoDiv.innerHTML = `
      <span>${index + 1}. ${track.name}</span>
      <span class="text-gray-400">${duration} - ${new Date().getFullYear()}</span>
    `;
    demosContainer.appendChild(demoDiv);
  });
  
  // Discography (using top artists' albums as placeholder)
  const discographyContainer = document.getElementById('modalDiscography')!;
  discographyContainer.innerHTML = '';
  globalEnrichedTopArtists.slice(0, 5).forEach(artist => {
    const releaseDiv = document.createElement('div');
    releaseDiv.className = 'flex items-center space-x-3';
    releaseDiv.innerHTML = `
      <img src="${artist.images[0]?.url || '/placeholder.png'}" alt="${artist.name}" class="w-12 h-12 rounded">
      <div>
        <p class="font-medium">${artist.name}</p>
        <p class="text-sm text-gray-400">latest release</p>
      </div>
    `;
    discographyContainer.appendChild(releaseDiv);
  });
  
  console.log("Showing modal...");
  modal.classList.remove('hidden');
  console.log("Modal classes:", modal.className);
}

function closeProfileModal() {
  const modal = document.getElementById('profileModal')!;
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

// Initialize profile modal event listeners
document.addEventListener('DOMContentLoaded', async () => {
  console.log("DOM Content Loaded - Current path:", window.location.pathname);
  
  // Check if we're on the profile page
  if (window.location.pathname.includes('profile.html') || window.location.pathname.endsWith('/profile')) {
    console.log("On profile page, checking for stored data...");
    
    // Try to load data from localStorage first
    try {
      console.log("Checking localStorage...");
      const storedProfile = localStorage.getItem('spotifyProfile');
      const storedTracks = localStorage.getItem('spotifyTopTracks');
      const storedArtists = localStorage.getItem('enrichedArtists');
      
      console.log("localStorage check:", {
        hasProfile: !!storedProfile,
        hasTracks: !!storedTracks,
        hasArtists: !!storedArtists
      });
      
      if (storedProfile && storedTracks && storedArtists) {
        console.log("Found stored data, using it...");
        globalProfile = JSON.parse(storedProfile);
        globalTopTracks = JSON.parse(storedTracks);
        globalEnrichedTopArtists = JSON.parse(storedArtists);
        
        console.log("Parsed data:", {
          profile: globalProfile?.display_name,
          tracks: globalTopTracks?.items?.length,
          artists: globalEnrichedTopArtists?.length
        });
        
        const loadingScreen = document.getElementById('loadingScreen');
        const profileContent = document.getElementById('profileContent');
        
        console.log("UI elements:", {
          loadingScreen: !!loadingScreen,
          profileContent: !!profileContent
        });
        
        if (loadingScreen) loadingScreen.classList.add('hidden');
        if (profileContent) profileContent.classList.remove('hidden');
        
        console.log("About to call populateProfilePage...");
        await populateProfilePage();
        
        // Initialize widget drag and drop functionality
        initializeWidgetDragAndDrop();
        
        // Add re-authenticate button functionality
        const reAuthBtn = document.getElementById('reAuthBtn');
        if (reAuthBtn) {
          reAuthBtn.addEventListener('click', () => {
            clearAuthData();
            window.location.href = 'index.html';
          });
        }

        // Show visualization automatically
        showVisualizationSnapshot();
      } else {
        console.log("No stored data found, loading fresh...");
        loadProfilePage();
      }
    } catch (error) {
      console.error("Error loading stored data:", error);
      loadProfilePage();
    }
  } else {
    console.log("Not on profile page, skipping profile initialization");
  }
  
  // Close button handler (for modal on main page)
  const closeBtn = document.getElementById('closeProfile');
  if (closeBtn) {
    closeBtn.addEventListener('click', closeProfileModal);
  }
  
  // Close on backdrop click (for modal on main page)
  const modal = document.getElementById('profileModal');
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        closeProfileModal();
      }
    });
  }
  
  // Close on Escape key (for modal on main page)
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeProfileModal();
    }
  });
});

async function loadProfilePage() {
  try {
    console.log("Starting profile page load...");
    
    // Check if we have a valid token
    console.log("Checking for valid token...");
    const accessToken = await getValidToken();
    if (!accessToken) {
      console.log("No valid token, redirecting to main page for authentication...");
      window.location.href = 'index.html';
      return;
    }
    console.log("Token found:", accessToken ? "YES" : "NO");

    // Load profile data
    console.log("Fetching profile...");
    const profile = await fetchProfile(accessToken);
    globalProfile = profile;
    console.log("Profile loaded:", profile?.display_name);

    // Load top artists and tracks
    console.log("Fetching top artists and tracks...");
    const [topArtists, topTracks] = await Promise.all([
      fetchTopArtists(accessToken, TIME_RANGE, LIMIT),
      fetchTopTracks(accessToken, TIME_RANGE, LIMIT)
    ]);
    console.log("Top artists loaded:", topArtists?.items?.length);
    console.log("Top tracks loaded:", topTracks?.items?.length);

    globalTopTracks = topTracks;

    // Enrich artists with genre data
    console.log("Enriching artists with genre data...");
    globalEnrichedTopArtists = await fetchAndMergeArtistData(topArtists);
    console.log("Artists enriched:", globalEnrichedTopArtists?.length);

    // Store enriched artists in localStorage for profile page access
    localStorage.setItem('enrichedArtists', JSON.stringify(globalEnrichedTopArtists));

    // Hide loading screen and show content
    console.log("Updating UI...");
    const loadingScreen = document.getElementById('loadingScreen');
    const profileContent = document.getElementById('profileContent');
    
    if (loadingScreen) loadingScreen.classList.add('hidden');
    if (profileContent) profileContent.classList.remove('hidden');

    // Populate the profile page
    console.log("Populating profile page...");
    populateProfilePage();
    console.log("Profile page load complete!");

  } catch (error) {
    console.error("Error loading profile page:", error);
    console.error("Error stack:", error instanceof Error ? error.stack : 'No stack trace');
    // Show error message to user
    const loadingScreen = document.getElementById('loadingScreen');
    if (loadingScreen) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
      loadingScreen.innerHTML = `
        <div class="text-center">
          <p class="text-red-500 mb-4">Error loading profile data</p>
          <p class="text-gray-400 mb-4">${errorMessage}</p>
          <a href="index.html" class="bg-red-500 text-black px-4 py-2 rounded">Back to Home</a>
        </div>
      `;
    }
  }
}