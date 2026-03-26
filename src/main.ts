import * as d3 from "d3";

const CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID || "2e09b5c382a44f29a81b0c72ffba8b16";
const REDIRECT_URI = "http://127.0.0.1:5173/callback";
const SCOPES = "user-read-private user-read-email user-top-read";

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

// --- Entry point ---

const urlParams = new URLSearchParams(window.location.search);
const code = urlParams.get("code");

if (code) {
  // Returning from Spotify auth — exchange code for token, clean up URL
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
    .attr("cx", (d) => d.originalX)
    .attr("cy", (d) => d.originalY)
    .attr("r", (d) => (d.score * 50 + 2) * 0.7) // Slightly smaller for drill-down
    .attr("fill", "#FFFFFF")
    .attr("stroke", "#FFFFFF")
    .attr("stroke-width", 2)
    .attr("opacity", 0.8)
    .on("mouseover", function (event, d) {
      d3.select(this).attr("fill", "#F59E0B");

      d3.select("#tooltip")
        .style("opacity", 1)
        .html(
          `<strong>${d.genre}</strong><br/>
           ${currentView === 'artists' ? 'Followers: ' + (d.followers || 'N/A') : 'Popularity: ' + (d.popularity || 'N/A')}<br/>
           ${currentView === 'artists' ? 'Artist' : 'Song'}`,
        );
    })
    .on("mousemove", function (event) {
      d3.select("#tooltip")
        .style("left", event.pageX + 15 + "px")
        .style("top", event.pageY + 15 + "px");
    })
    .on("mouseout", function () {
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
  const newLabels = globalG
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
    .text((d) => d.genre.length > 15 ? d.genre.substring(0, 15) + "..." : d.genre);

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

        d3.select("#tooltip")
          .style("opacity", 1)
          .html(
            `<strong>${d.genre}</strong><br/>
             ${currentView === 'artists' ? 'Followers: ' + (d.followers || 'N/A') : 'Popularity: ' + (d.popularity || 'N/A')}<br/>
             ${currentView === 'artists' ? 'Artist' : 'Song'}`,
          );
      })
      .on("mousemove", function (event) {
        d3.select("#tooltip")
          .style("left", event.pageX + 15 + "px")
          .style("top", event.pageY + 15 + "px");
      })
      .on("mouseout", function () {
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
      .text((d) => d.genre.length > 15 ? d.genre.substring(0, 15) + "..." : d.genre);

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
  if (!verifier) throw new Error("No PKCE verifier found in localStorage.");

  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: verifier,
  });

  const result = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
  });

  if (!result.ok)
    throw new Error(
      `Token exchange failed: ${result.status} ${result.statusText}`,
    );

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
  const checkbox = document.getElementById(
    "showGenreNames",
  ) as HTMLInputElement;
  checkbox.addEventListener("change", () => {
    const show = checkbox.checked;
    d3.selectAll(".genre-label").style("display", show ? "block" : "none");
  });
  document.getElementById("displayName")!.innerText = profile.display_name;
  if (profile.images[0]) {
    const profileImage = new Image(200, 200);
    profileImage.src = profile.images[0].url;
    document.getElementById("avatar")!.appendChild(profileImage);
  }
  document.getElementById("id")!.innerText = profile.id;
  document.getElementById("email")!.innerText = profile.email;
  document.getElementById("uri")!.innerText = profile.uri;
  document
    .getElementById("uri")!
    .setAttribute("href", profile.external_urls.spotify);
  document.getElementById("url")!.innerText = profile.href;
  document.getElementById("url")!.setAttribute("href", profile.href);
  document.getElementById("imgUrl")!.innerText =
    profile.images[0]?.url ?? "(no profile image)";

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

  document.getElementById("artistName")!.innerText = artist.name;
  if (artist.images[0]) {
    const artistImage = new Image(200, 200);
    artistImage.src = artist.images[0].url;
    document.getElementById("artistAvatar")!.appendChild(artistImage);
  }
  document.getElementById("artistId")!.innerText = artist.id;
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
