/*
 * Nearby: draws the saved food and coffee places on a schematic map (rings and dots, no map tiles)
 * centred on the visitor, who zooms in and out to see fewer or more of them.
 * The visitor's position is only used here in the page; it is never sent anywhere.
 */
(function () {
  "use strict";

  var SVG_NS = "http://www.w3.org/2000/svg";
  var MAP_R = 150; // the zoom level is the distance, in km, that this many SVG units stand for
  var HALF = 180; // half the shorter side of the drawing, in SVG units
  var PIN_R = 6;
  var PIN_GAP = 13; // dots are nudged apart until their centres are at least this far from each other
  var MERGE_FROM = 24; // with more places than this in view, dots that would overlap merge into one counted bubble
  var MERGE_MAX = 13; // the furthest apart, in SVG units, that two dots can be and still merge
  var SHIFT_MAX = 14; // a bubble pushed further than this from where its places are merges with the one it is pressed against
  var MAP_MIN_PX = 260; // a window too short to give the map this much height scrolls instead
  var PAGE_GAP = 12; // room left between the map and the footer
  var ZOOM_MIN_KM = 0.2;
  var ZOOM_MAX_KM = 40; // the map always zooms out at least this far, and further only as far as there are places to show
  var ZOOM_ROOM = 1.05; // at its furthest the map leaves this much room beyond the furthest place
  var EARTH_KM = 20016; // half way round the world: nothing is further off than this
  var ZOOM_STEP = 1.5; // one press of + or -
  var REACH = 1.7; // places this far past the edge are packed too, so zooming out has something to bring into view
  var SETTLE_MS = 120; // wait for a pause in zoom input before packing the bubbles
  var EASE_MS = 460; // how long they then take to ease into their new places
  var HOLD_IN = 1.9; // after that pause, a large change can pack before the picture finishes gliding
  var HOLD_OUT = 0.55;
  var GLIDE = { step: 18, wheel: 30, pinch: 48 }; // how briskly the picture catches up with the zoom asked for
  var FIT_COUNT = 5; // with a location, the map opens wide enough to hold this many places
  var BROWSE_KM = 3; // without one, it opens on the thickest cluster at this zoom
  var FAR_KM = 30; // farther than this from every place, the visitor's position is not a useful centre
  var CLUSTER_KM = 3;
  var DEFAULT_CENTER = { lat: 1.3521, lng: 103.8198 };
  var COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  var COMPASS_WORDS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
  var CATS = ["food", "coffee"];
  var CAT_NAMES = { food: "Good Food", coffee: "Good Coffee" };

  /* ---------- geometry ---------- */

  function toRad(deg) {
    return (deg * Math.PI) / 180;
  }

  function distanceKm(a, b) {
    var dLat = toRad(b.lat - a.lat);
    var dLng = toRad(b.lng - a.lng);
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 6371.0088 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  // East and north offset of p from center, in km: its true distance, in its true direction. Close by this is an
  // ordinary street map; far off, every place still sits on the ring of its own distance, so nothing wraps round.
  function offsetKm(center, p) {
    var km = distanceKm(center, p);
    if (km < 1e-9) return { x: 0, y: 0 };
    var lat1 = toRad(center.lat);
    var lat2 = toRad(p.lat);
    var dLng = toRad(p.lng - center.lng);
    var east = Math.sin(dLng) * Math.cos(lat2);
    var north = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
    var size = Math.sqrt(east * east + north * north);
    if (size < 1e-12) return { x: 0, y: km }; // the far side of the world, where every way is the same
    return { x: (km * east) / size, y: (km * north) / size };
  }

  function compassIndex(x, y) {
    var deg = (Math.atan2(x, y) * 180) / Math.PI; // 0 is north, clockwise
    return ((Math.round(deg / 45) % 8) + 8) % 8;
  }

  function formatDistance(km) {
    var m = Math.max(10, Math.round((km * 1000) / 10) * 10);
    if (m < 1000) return m + " m";
    if (km < 10) return km.toFixed(1) + " km";
    return thousands(Math.round(km)) + " km";
  }

  function thousands(n) {
    return String(n).replace(/\B(?=(\d{3})+$)/g, ",");
  }

  function formatRing(km) {
    return km < 1 ? Math.round(km * 1000) + " m" : km >= 1000 ? thousands(Math.round(km)) + " km" : Math.round(km * 10) / 10 + " km";
  }

  // The smallest of 1, 2, 5 times a power of ten that is not below km: spacing for the plain scale rings.
  function niceStep(km) {
    var pow = Math.pow(10, Math.floor(Math.log(km) / Math.LN10));
    var f = km / pow;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
  }

  // maxKm is how far out this map goes; left out, it is the least any map does.
  function clampZoom(km, maxKm) {
    return Math.min(maxKm || ZOOM_MAX_KM, Math.max(ZOOM_MIN_KM, km));
  }

  // The slider runs 0 (furthest out) to 100 (closest in), evenly in ratio rather than in km.
  function zoomToSlider(km, maxKm) {
    return Math.round((1 - Math.log(clampZoom(km, maxKm) / ZOOM_MIN_KM) / Math.log((maxKm || ZOOM_MAX_KM) / ZOOM_MIN_KM)) * 100);
  }

  function sliderToZoom(value, maxKm) {
    return clampZoom(ZOOM_MIN_KM * Math.pow((maxKm || ZOOM_MAX_KM) / ZOOM_MIN_KM, 1 - value / 100), maxKm);
  }

  // How far out a map of these places goes: far enough to bring the furthest of them onto it, and no further.
  function zoomLimit(sortedKm) {
    var far = sortedKm.length ? sortedKm[sortedKm.length - 1] : 0;
    return Math.min(EARTH_KM, Math.max(ZOOM_MAX_KM, far * ZOOM_ROOM));
  }

  // The zoom that holds the FIT_COUNT nearest places with a little room to spare, never closer than floorKm.
  function fitViewKm(sortedKm, floorKm) {
    if (!sortedKm.length) return clampZoom(floorKm);
    var d = sortedKm[Math.min(sortedKm.length, FIT_COUNT) - 1] * 1.15;
    return clampZoom(Math.max(floorKm, d));
  }

  // Centre of the tightest cluster of places: where the map opens when it cannot use the visitor's position.
  function densestCenter(list) {
    if (!list.length) return null;
    var best = null;
    var bestCount = 0;
    for (var i = 0; i < list.length; i++) {
      var near = [];
      for (var j = 0; j < list.length; j++) {
        if (distanceKm(list[i], list[j]) <= CLUSTER_KM) near.push(list[j]);
      }
      if (near.length > bestCount) {
        bestCount = near.length;
        best = near;
      }
    }
    var lat = 0;
    var lng = 0;
    for (var k = 0; k < best.length; k++) {
      lat += best[k].lat;
      lng += best[k].lng;
    }
    return { lat: lat / best.length, lng: lng / best.length };
  }

  // Nudges overlapping pins apart so every number stays readable. Nodes marked fixed do not move.
  function relax(nodes, minDist, passes) {
    var limit = passes || 12;
    for (var pass = 0; pass < limit; pass++) {
      var moved = false;
      for (var i = 0; i < nodes.length; i++) {
        for (var j = i + 1; j < nodes.length; j++) {
          var a = nodes[i];
          var b = nodes[j];
          if (a.fixed && b.fixed) continue;
          var dx = b.x - a.x;
          var dy = b.y - a.y;
          var d = Math.sqrt(dx * dx + dy * dy);
          var need = a.r && b.r ? a.r + b.r + 1 : minDist; // nodes that know their own size keep that much apart
          if (d >= need - 0.01) continue;
          if (d < 0.01) {
            var angle = (i * 7 + j * 3) * 0.9; // same spot: pick a repeatable direction
            dx = Math.cos(angle);
            dy = Math.sin(angle);
            d = 1;
          }
          var push = (need - d) / d;
          var shareA = a.fixed ? 0 : b.fixed ? 1 : 0.5;
          var shareB = b.fixed ? 0 : a.fixed ? 1 : 0.5;
          a.x -= dx * push * shareA;
          a.y -= dy * push * shareA;
          b.x += dx * push * shareB;
          b.y += dy * push * shareB;
          moved = true;
        }
      }
      if (!moved) break;
    }
    return nodes;
  }

  function bubbleRadius(count) {
    return count === 1 ? PIN_R : Math.min(17, 6.5 + 1.7 * Math.sqrt(count));
  }

  // Merges points that would overlap into groups. Only points of the same list and the same travel band merge,
  // so a bubble keeps one colour and never straddles a ring. Points come nearest first and groups keep that order.
  function gather(points, mergeDist) {
    var groups = [];
    points.forEach(function (p) {
      var best = null;
      var bestD = Infinity;
      if (mergeDist > 0) {
        for (var i = 0; i < groups.length; i++) {
          var g = groups[i];
          if (g.cat !== p.cat || g.band !== p.band) continue;
          var d = Math.sqrt((g.x - p.x) * (g.x - p.x) + (g.y - p.y) * (g.y - p.y));
          var reach = g.items.length > 1 ? Math.max(mergeDist, bubbleRadius(g.items.length) + 4) : mergeDist;
          if (d < reach && d < bestD) {
            best = g;
            bestD = d;
          }
        }
      }
      if (best) {
        var n = best.items.length;
        best.x = (best.x * n + p.x) / (n + 1);
        best.y = (best.y * n + p.y) / (n + 1);
        best.items.push(p.item);
      } else {
        groups.push({ x: p.x, y: p.y, cat: p.cat, band: p.band, items: [p.item] });
      }
    });
    if (mergeDist <= 0) return groups;

    // A bubble drifts as it takes places in, and can end up sitting on a neighbour. Fold those together.
    for (var round = 0; round < 6; round++) {
      var folded = false;
      for (var a = 0; a < groups.length; a++) {
        for (var b = groups.length - 1; b > a; b--) {
          var ga = groups[a];
          var gb = groups[b];
          if (ga.cat !== gb.cat || ga.band !== gb.band) continue;
          var na = ga.items.length;
          var nb = gb.items.length;
          var apart = Math.sqrt((ga.x - gb.x) * (ga.x - gb.x) + (ga.y - gb.y) * (ga.y - gb.y));
          if (apart >= Math.max(mergeDist, Math.max(bubbleRadius(na), bubbleRadius(nb)) + 2)) continue;
          ga.x = (ga.x * na + gb.x * nb) / (na + nb);
          ga.y = (ga.y * na + gb.y * nb) / (na + nb);
          ga.items = ga.items.concat(gb.items);
          groups.splice(b, 1);
          folded = true;
        }
      }
      if (!folded) break;
    }
    return groups;
  }

  // After the bubbles have been packed, one that was pushed a long way from where its places are merges with a
  // bubble of the same list and band that it is pressed against. Says whether it merged anything; if so every
  // bubble is put back where its places really are, to be packed again.
  function foldCrowded(nodes, maxShift) {
    var merged = false;
    function shift(node) {
      return Math.sqrt((node.x - node.homeX) * (node.x - node.homeX) + (node.y - node.homeY) * (node.y - node.homeY));
    }
    for (var a = 0; a < nodes.length; a++) {
      for (var b = nodes.length - 1; b > a; b--) {
        var na = nodes[a];
        var nb = nodes[b];
        if (na.cat !== nb.cat || na.band !== nb.band) continue;
        var apart = Math.sqrt((na.x - nb.x) * (na.x - nb.x) + (na.y - nb.y) * (na.y - nb.y));
        if (apart - na.r - nb.r > 2) continue; // not touching
        if (shift(na) <= maxShift && shift(nb) <= maxShift) continue; // both close enough to home
        var ca = na.items.length;
        var cb = nb.items.length;
        na.homeX = (na.homeX * ca + nb.homeX * cb) / (ca + cb);
        na.homeY = (na.homeY * ca + nb.homeY * cb) / (ca + cb);
        na.items = na.items.concat(nb.items);
        nodes.splice(b, 1);
        merged = true;
      }
    }
    if (merged) {
      nodes.forEach(function (node) {
        node.x = node.homeX;
        node.y = node.homeY;
      });
    }
    return merged;
  }

  function normalise(list, cat) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length; i++) {
      var p = list[i] || {};
      var lat = Number(p.lat);
      var lng = Number(p.lng);
      if (!p.name || p.lat == null || p.lng == null || !isFinite(lat) || !isFinite(lng)) continue;
      out.push({
        id: cat + "-" + i,
        cat: cat,
        name: String(p.name),
        lat: lat,
        lng: lng,
        address: p.address ? String(p.address) : "",
        desc: p.desc ? String(p.desc) : "",
        note: p.note ? String(p.note) : "",
        url: p.url ? String(p.url) : "",
        tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
        type: p.type ? String(p.type) : "",
        price: p.price ? String(p.price) : "",
        rating: isFinite(Number(p.rating)) && Number(p.rating) > 0 ? Number(p.rating) : 0,
        reviews: isFinite(Number(p.reviews)) && Number(p.reviews) > 0 ? Number(p.reviews) : 0,
        approx: p.approx ? String(p.approx) : "", // set when the pin sits on a landmark (a mall, a building) rather than the door
        paused: !!p.paused, // temporarily closed when the list was last checked
      });
    }
    return out;
  }

  // Searching by name around the pin, rather than by name alone, lands on the right branch of a chain.
  function mapsUrl(p) {
    if (/^https?:\/\//.test(p.url)) return p.url;
    return "https://www.google.com/maps/search/" + encodeURIComponent(p.name) + "/@" + p.lat.toFixed(6) + "," + p.lng.toFixed(6) + ",17z";
  }

  function ratingText(p) {
    if (!p.rating) return "";
    var text = p.rating.toFixed(1) + " on Google";
    if (p.reviews) text += " (" + String(Math.round(p.reviews)).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + ")";
    return text;
  }

  function walkMinutes(km) {
    return Math.max(1, Math.round((km * 1.3 * 1000) / 80)); // streets run about 1.3x the straight line
  }

  // How you would get there: on foot within ten minutes, by bus or MRT, by taxi, or further than that.
  // Each of the first three is a ring on the map.
  var WALK_MIN = 10;
  var WALK_KM = ((WALK_MIN + 0.5) * 80) / 1300; // the straight-line distance walkMinutes still rounds to WALK_MIN
  var TRANSIT_KM = 3;
  var TAXI_KM = 10;
  // ring names the range on its button; arc is what is written along the ring itself, fullest wording first,
  // with shorter ones for a ring drawn too small to carry it.
  var BANDS = [
    { id: "walk", km: WALK_KM, ring: "Walk \u00b7 " + WALK_MIN + " min", arc: ["Walk \u00b7 " + WALK_MIN + " min \u00b7 " + formatDistance(WALK_KM), "Walk \u00b7 " + WALK_MIN + " min", "Walk"] },
    { id: "transit", km: TRANSIT_KM, ring: "Bus / MRT \u00b7 " + TRANSIT_KM + " km", arc: ["Bus / MRT \u00b7 " + TRANSIT_KM + " km", "Bus / MRT"] },
    { id: "taxi", km: TAXI_KM, ring: "Taxi \u00b7 " + TAXI_KM + " km", arc: ["Taxi \u00b7 " + TAXI_KM + " km", "Taxi"] },
  ];

  function bandIndex(km) {
    if (walkMinutes(km) <= WALK_MIN) return 0;
    if (km <= TRANSIT_KM) return 1;
    if (km <= TAXI_KM) return 2;
    return 3;
  }

  // Each band has a zoom of its own, at which its ring just about fills the map.
  var TIER_FIT = 1.15;
  var RING_HOLD = 60; // a ring drawn smaller than this is too small to hold its dots, so they may spill over it

  function tierZoom(index) {
    return BANDS[index].km * TIER_FIT;
  }

  // A ring's label is written along the ring itself, in place of that stretch of the line. Where it goes: the
  // first of these places round the ring where the whole stretch is on the map, clear of the controls along
  // the bottom and the north arrow, and not under a dot. Angles run clockwise from east, so 90 is the bottom
  // of the ring. With every place taken it settles for the first one on the map.
  var RING_SPOTS = [90, 270, 135, 45, 225, 315, 180, 0];
  var RING_MIN = 24; // a ring drawn smaller than this carries no wording
  var ARC_MAX = 1.45; // nor does wording go further round its ring than this, in radians

  function ringPoint(r, deg) {
    var angle = (deg * Math.PI) / 180;
    return { x: r * Math.cos(angle), y: r * Math.sin(angle) };
  }

  // The middle of a label of the given width centred at one angle on a ring, or null if it would not fit there.
  function ringAt(r, deg, half, width) {
    var span = (width || 40) / r;
    if (r < RING_MIN || span > ARC_MAX) return null;
    var reach = ((span / 2) * 180) / Math.PI;
    for (var i = -1; i <= 1; i++) {
      var p = ringPoint(r, deg + i * reach);
      if (Math.abs(p.x) > half.x - 10 || p.y > half.y - 30 || p.y < -half.y + 12) return null;
      if (p.x > half.x - 46 && p.y < -half.y + 46) return null;
    }
    var mid = ringPoint(r, deg);
    return { x: Math.round(mid.x * 10) / 10 + 0, y: Math.round(mid.y * 10) / 10 + 0 }; // + 0 turns a negative zero into zero
  }

  function ringSpot(r, half, width, blockers) {
    var w = (width || 40) / 2;
    var fallback = null;
    for (var i = 0; i < RING_SPOTS.length; i++) {
      var spot = ringAt(r, RING_SPOTS[i], half, width);
      if (!spot) continue;
      if (!fallback) fallback = spot;
      var at = (RING_SPOTS[i] * Math.PI) / 180;
      var clear = true;
      for (var k = 0; blockers && k < blockers.length; k++) {
        var block = blockers[k];
        var out = Math.sqrt(block.x * block.x + block.y * block.y);
        if (Math.abs(out - r) >= block.r + 8) continue; // not on this ring's line
        var turn = Math.abs(Math.atan2(block.y, block.x) - at);
        if (turn > Math.PI) turn = 2 * Math.PI - turn;
        if (turn * r < w + block.r + 2) {
          clear = false;
          break;
        }
      }
      if (clear) return spot;
    }
    return fallback;
  }

  // The path round part of a ring, from one angle to another: sweep 1 runs clockwise, 0 the other way.
  function ringArc(r, fromDeg, toDeg, sweep) {
    var a = ringPoint(r, fromDeg);
    var b = ringPoint(r, toDeg);
    var large = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
    return "M" + a.x.toFixed(2) + " " + a.y.toFixed(2) + " A" + r.toFixed(2) + " " + r.toFixed(2) + " 0 " + large + " " + sweep + " " + b.x.toFixed(2) + " " + b.y.toFixed(2);
  }

  function shorten(text, max) {
    return text.length > max ? text.slice(0, max - 1).replace(/\s+$/, "") + "…" : text;
  }

  /* ---------- page ---------- */

  function init(doc) {
    var rootEl = doc.getElementById("nearby");
    var dataEl = doc.getElementById("nearby-data");
    if (!rootEl || !dataEl) return null;

    var win = doc.defaultView || window;
    var nav = win.navigator || {};
    var data = {};
    try {
      data = JSON.parse(dataEl.textContent) || {};
    } catch (e) {
      data = {};
    }

    var places = { food: normalise(data.food, "food"), coffee: normalise(data.coffee, "coffee") };
    var everything = places.food.concat(places.coffee); // one list; each place remembers which of the two it came from
    var clusterCache = {};

    var mapEl = doc.getElementById("nb-map");
    var svg = doc.getElementById("nb-svg");
    var cardEl = doc.getElementById("nb-card");
    var tiersEl = doc.getElementById("nb-tiers");
    var topEl = doc.getElementById("nb-top");
    var tallyEl = doc.getElementById("nb-tally");
    var noticeEl = doc.getElementById("nb-notice");
    var statusEl = doc.getElementById("nb-status");
    var locateBtn = doc.getElementById("nb-locate");
    var locateLabel = locateBtn.querySelector("span");
    var zoomInBtn = doc.getElementById("nb-zoom-in");
    var zoomOutBtn = doc.getElementById("nb-zoom-out");
    var zoomRange = doc.getElementById("nb-zoom-range");
    var keys = Array.prototype.slice.call(rootEl.querySelectorAll(".nb-key"));

    var state = {
      on: { food: true, coffee: true }, // which of the two lists are showing
      user: null, // { lat, lng, acc } once the visitor shares a position
      error: null, // "denied" | "failed" | "unsupported"
      locating: false,
      viewKm: BROWSE_KM, // zoom: the distance MAP_R stands for
      activeId: null, // the place whose card is open
      group: null, // ids of the places in the bubble whose card is open
      fixed: false, // true while the page is pinned to the window and does not scroll
    };
    var view = {
      located: false,
      farKm: null,
      all: [],
      pins: {}, // place id -> the dot or bubble in view that holds it
      nodes: [], // the dots and bubbles in view
      marks: [], // those, and the ones packed just past the edge
      ghosts: [], // marks on their way out
      spots: {}, // where each ring's label sits, kept while the map is moving
      order: [],
      hoverId: null,
      half: { x: HALF, y: HALF },
      inView: 0,
      maxKm: ZOOM_MAX_KM, // how far out this map zooms: just enough for the furthest place showing
      drawKm: BROWSE_KM, // the zoom the picture is at; it glides towards state.viewKm
      layoutKm: BROWSE_KM, // the zoom the bubbles were last packed for
    };
    // With reduced motion, the picture follows the input immediately and the bubbles settle in one redraw.
    var MOTION = !!win.matchMedia && !win.matchMedia("(prefers-reduced-motion: reduce)").matches;

    function el(tag, cls, text) {
      var node = doc.createElement(tag);
      if (cls) node.className = cls;
      if (text != null) node.textContent = text;
      return node;
    }

    function svgEl(tag, attrs, text) {
      var node = doc.createElementNS(SVG_NS, tag);
      for (var key in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, key)) node.setAttribute(key, attrs[key]);
      }
      if (text != null) node.textContent = text;
      return node;
    }

    function clear(node) {
      while (node.firstChild) node.removeChild(node.firstChild);
    }

    function shownList() {
      return everything.filter(function (p) {
        return state.on[p.cat];
      });
    }

    function filterKey() {
      return CATS.filter(function (cat) {
        return state.on[cat];
      }).join("+");
    }

    /* Works out the centre of the map and how far each place showing is from it. */
    function compute() {
      var list = shownList();
      var key = filterKey();
      var center = null;
      view.located = false;
      view.farKm = null;

      if (state.user) {
        var nearest = Infinity;
        for (var i = 0; i < list.length; i++) {
          nearest = Math.min(nearest, distanceKm(state.user, list[i]));
        }
        if (!list.length || nearest <= FAR_KM) {
          center = state.user;
          view.located = true;
        } else {
          view.farKm = nearest;
        }
      }
      if (!center) {
        if (!(key in clusterCache)) clusterCache[key] = densestCenter(list);
        center = clusterCache[key] || DEFAULT_CENTER;
      }

      var all = list.map(function (p) {
        return { place: p, km: distanceKm(center, p), off: offsetKm(center, p) };
      });
      all.sort(function (a, b) {
        return a.km - b.km;
      });
      view.all = all;
      view.maxKm = zoomLimit(
        all.map(function (item) {
          return item.km;
        })
      );
    }

    function fitZoom() {
      if (!view.located) {
        state.viewKm = BROWSE_KM;
        return;
      }
      // Wide enough for the nearest few places, then out to the next of the three travel rings.
      var fit = fitViewKm(
        view.all.map(function (item) {
          return item.km;
        }),
        tierZoom(0)
      );
      for (var i = 0; i < BANDS.length; i++) {
        if (fit <= tierZoom(i) + 1e-9) {
          fit = tierZoom(i);
          break;
        }
      }
      state.viewKm = fit;
    }

    /* ---------- status line ---------- */

    function renderStatus() {
      var fallback = "this starts where the dots are thickest";
      var text;
      if (state.locating) {
        text = "Finding you…";
      } else if (state.user && view.located) {
        text = "Centred on you";
        if (state.user.acc) text += ", give or take " + formatDistance(state.user.acc / 1000);
        text += ".";
      } else if (state.user) {
        text = "Nothing here within " + FAR_KM + " km of you; the closest is " + formatDistance(view.farKm) + " away. So " + fallback + ".";
      } else if (state.error === "denied") {
        text = "Location access was declined, so " + fallback + ". You can allow it in your browser's site settings.";
      } else if (state.error === "failed") {
        text = "Couldn't get a fix on your location, so " + fallback + " for now.";
      } else if (state.error === "unsupported") {
        text = "This browser can't share a location, so " + fallback + ".";
      } else {
        text = "Share your location to centre the map on you. It stays in your browser. Until then, " + fallback + ".";
      }
      statusEl.textContent = text; // read out by screen readers; not shown

      // Only what the visitor needs to act on is put on the map itself.
      var note = "";
      if (!state.locating) {
        if (state.error === "denied") note = "Location access was declined. You can allow it in your browser's site settings.";
        else if (state.error === "failed") note = "Couldn't get a fix on your location.";
        else if (state.error === "unsupported") note = "This browser can't share a location.";
        else if (state.user && !view.located) note = "Nothing within " + FAR_KM + " km of you; the closest is " + formatDistance(view.farKm) + " away. This is where the dots are thickest.";
      }
      noticeEl.textContent = note;
      noticeEl.hidden = !note;

      locateBtn.disabled = state.locating;
      if (state.locating) locateBtn.setAttribute("aria-busy", "true");
      else locateBtn.removeAttribute("aria-busy");
      locateLabel.textContent = state.locating ? "Finding you…" : state.user ? "Update location" : "Use my location";
      locateBtn.title = locateLabel.textContent; // a narrow page shows the icon alone
    }

    /* ---------- map ---------- */

    // The drawing is kept in layers, bottom to top, so each can be redrawn without disturbing the others.
    // Let the SVG receive touches while its decorative rings are being redrawn.
    var backLayer = svgEl("g", { class: "nb-back", "pointer-events": "none" });
    var ghostLayer = svgEl("g", { class: "nb-ghosts", "aria-hidden": "true" });
    var markLayer = svgEl("g", { class: "nb-marks" });
    var centreLayer = svgEl("g", { class: "nb-centre", "aria-hidden": "true" });
    var activeLayer = svgEl("g", { class: "nb-active", "aria-hidden": "true" });
    var haloEl = svgEl("circle", { class: "nb-active-halo", r: PIN_R + 5, visibility: "hidden" });
    var nameEl = svgEl("text", { class: "nb-active-label", visibility: "hidden" });
    activeLayer.appendChild(haloEl);
    activeLayer.appendChild(nameEl);
    clear(svg);
    [backLayer, ghostLayer, markLayer, centreLayer, activeLayer].forEach(function (layer) {
      svg.appendChild(layer);
    });

    // Half the width and height of the drawing in SVG units. The shorter side is always HALF;
    // a wider or taller box simply shows more of the map on that side.
    function viewHalf() {
      var w = mapEl.clientWidth;
      var h = mapEl.clientHeight;
      if (!w || !h) return { x: HALF, y: HALF };
      return w >= h ? { x: (HALF * w) / h, y: HALF } : { x: HALF, y: (HALF * h) / w };
    }

    function focusedPin() {
      var focused = doc.activeElement;
      return focused && focused !== svg && svg.contains(focused) && focused.getAttribute ? focused.getAttribute("data-id") : null;
    }

    function refocus(id) {
      if (id && view.pins[id] && view.pins[id].el.focus) view.pins[id].el.focus();
    }

    /* Draws the whole map afresh at the zoom asked for, with nothing in motion. */
    function renderMap() {
      var focusedId = focusedPin();
      pinch = null; // a full redraw replaces any pins under the fingers
      view.half = viewHalf();
      view.drawKm = state.viewKm;
      glide.v = 0;
      ease.from = null;
      clear(ghostLayer);
      view.ghosts = [];
      view.spots = {};
      var scale = MAP_R / state.viewKm; // SVG units per km
      buildMarks(pack(scale), scale);

      clear(centreLayer);
      centreLayer.setAttribute("class", "nb-centre" + (view.located ? " is-you" : ""));
      if (view.located) {
        centreLayer.appendChild(svgEl("circle", { class: "nb-pulse", r: 14 }));
        centreLayer.appendChild(svgEl("circle", { class: "nb-you", r: 5 }));
        centreLayer.appendChild(svgEl("text", { class: "nb-you-label", x: 0, y: -10 }, "You"));
      } else {
        centreLayer.appendChild(svgEl("path", { class: "nb-cross", d: "M-6 0 H6 M0 -6 V6" }));
      }

      paint(true);
      paintActive();
      setTabStop();
      renderZoom();
      renderTally();
      refocus(focusedId);
    }

    // Packs the places for one zoom level into dots and bubbles, nearest first, none covering another.
    function pack(scale) {
      var half = view.half;
      var points = [];
      var near = 0;
      view.all.forEach(function (item) {
        var x = item.off.x * scale;
        var y = -item.off.y * scale;
        if (Math.abs(x) > half.x * REACH + 30 || Math.abs(y) > half.y * REACH + 30) return;
        if (Math.abs(x) <= half.x + 30 && Math.abs(y) <= half.y + 30) near += 1;
        var band = 0;
        if (view.located) {
          band = bandIndex(item.km);
          // A ring drawn too small to matter does not keep places on either side of it apart.
          while (band < BANDS.length && BANDS[band].km * scale < RING_HOLD) band += 1;
        }
        points.push({ x: x, y: y, cat: item.place.cat, band: band, item: item });
      });
      // A crowded map merges dots that would sit on top of each other; a sparse one keeps every dot.
      var mergeDist = Math.min(MERGE_MAX, Math.max(0, (near - MERGE_FROM) * 0.4));
      var nodes = gather(points, mergeDist);
      for (var attempt = 0; attempt < 6; attempt++) {
        layOut(nodes, scale);
        if (!mergeDist || attempt === 5 || !foldCrowded(nodes, SHIFT_MAX)) break;
      }
      nodes.forEach(function (node) {
        node.items.sort(function (a, b) {
          return a.km - b.km;
        });
        node.shown = Math.abs(node.x) <= half.x - PIN_R - 2 && Math.abs(node.y) <= half.y - PIN_R - 2;
      });
      return nodes;
    }

    // Puts a freshly packed set of dots and bubbles on the map, in place of the last.
    function buildMarks(nodes, scale) {
      clear(markLayer);
      view.pins = {};
      view.nodes = [];
      view.marks = [];
      view.hoverId = null;
      view.inView = 0;
      // Drawn furthest first, so the nearest dots end up on top.
      for (var n = nodes.length - 1; n >= 0; n--) drawPin(nodes[n], scale);
      view.order = [];
      nodes.forEach(function (node) {
        if (!node.shown) return;
        view.inView += node.items.length;
        view.order.push(node.items[0].place.id);
      });
      view.layoutKm = state.viewKm;
    }

    // How wide a piece of wording is drawn, in SVG units: measured where the browser can, reckoned where it cannot.
    var widths = {};
    function textWidth(cls, text, perChar) {
      var key = cls + "|" + text;
      if (widths[key]) return widths[key];
      var width = 0;
      var probe = svgEl("text", { class: cls, visibility: "hidden" }, text);
      if (probe.getComputedTextLength) {
        svg.appendChild(probe);
        try {
          width = probe.getComputedTextLength();
        } catch (e) {
          width = 0;
        }
        svg.removeChild(probe);
      }
      if (width > 0) {
        widths[key] = width;
        return width;
      }
      return text.length * perChar;
    }

    /* The rings, their labels and the north arrow. Cheap enough to redraw on every frame of a zoom. */
    function drawBack(scale, atRest) {
      var half = view.half;
      var reach = Math.sqrt(half.x * half.x + half.y * half.y);
      clear(backLayer);

      // At rest a label goes where no dot covers it. While the map is moving it keeps the place it had, so that
      // it rides its ring instead of hopping about.
      var blockers = [];
      if (atRest) {
        view.nodes.forEach(function (mark) {
          blockers.push({ x: mark.kx * scale, y: mark.ky * scale, r: mark.kr * scale });
        });
        if (view.located) blockers.push(YOU);
      }
      var spots = {};
      var halos = [];
      var labels = [];
      // Writes a ring's label along the ring: the fullest wording that fits. Says where it went and how much
      // of the ring it takes up, in degrees either side, so the line can be left out there.
      function label(key, cls, band, r, texts, perChar) {
        for (var i = 0; i < texts.length; i++) {
          var width = textWidth(cls, texts[i], perChar);
          var spot = !atRest && view.spots[key] != null ? ringAt(r, view.spots[key], half, width) : null;
          if (!spot) spot = ringSpot(r, half, width, blockers);
          if (!spot) continue;
          var deg = (Math.round((Math.atan2(spot.y, spot.x) * 180) / Math.PI) + 360) % 360;
          spots[key] = deg;
          // Along the lower half the wording runs anticlockwise, so that it reads the right way up.
          var lower = spot.y > 0.01;
          var room = Math.min(170, (((width * 0.75 + 12) / r) * 180) / Math.PI);
          var id = "nb-arc-" + key.replace(/[^a-z0-9]/gi, "_");
          labels.push(svgEl("path", { id: id, class: "nb-arc", d: lower ? ringArc(r, deg + room, deg - room, 0) : ringArc(r, deg - room, deg + room, 1) }));
          // The wording is drawn twice: first as a soft outline in the colour of the map, to lift it off whatever
          // crosses behind, then the letters themselves on top. One element doing both would not do: along a
          // path each letter is painted on its own, and its outline would eat into the letter before it.
          var attrs = { class: cls.replace("-label", "-halo"), dy: "3.4", "aria-hidden": "true" }; // dy: half the height of a capital, so the line runs through the middle of the letters
          var halo = svgEl("text", attrs);
          halo.appendChild(svgEl("textPath", { href: "#" + id, startOffset: "50%" }, texts[i]));
          halos.push(halo);
          attrs = { class: cls, dy: "3.4" };
          if (band) attrs["data-band"] = band;
          var text = svgEl("text", attrs);
          text.appendChild(svgEl("textPath", { href: "#" + id, startOffset: "50%" }, texts[i]));
          labels.push(text);
          for (var along = -width / 2; along <= width / 2 + 0.01; along += 8) {
            var p = ringPoint(r, deg + ((along / r) * 180) / Math.PI);
            blockers.push({ x: p.x, y: p.y, r: 6 });
          }
          return { deg: deg, gap: (((width / 2 + 5) / r) * 180) / Math.PI };
        }
        return null;
      }
      // The line of a ring: all the way round, or with a gap where its label is written.
      function edge(cls, band, r, at) {
        var attrs = { class: cls };
        if (band) attrs["data-band"] = band;
        if (at) {
          attrs.d = ringArc(r, at.deg + at.gap, at.deg - at.gap + 360, 1);
          backLayer.appendChild(svgEl("path", attrs));
        } else {
          attrs.r = r.toFixed(1);
          backLayer.appendChild(svgEl("circle", attrs));
        }
      }

      // The three travel rings, widest first so each one sits on top of the last.
      if (view.located) {
        for (var b = BANDS.length - 1; b >= 0; b--) {
          var zr = BANDS[b].km * scale;
          if (zr < 3) continue;
          backLayer.appendChild(svgEl("circle", { class: "nb-zone", "data-band": BANDS[b].id, r: zr.toFixed(1) }));
          edge("nb-zone-edge", BANDS[b].id, zr, label(BANDS[b].id, "nb-zone-label", BANDS[b].id, zr, BANDS[b].arc, 5.6));
        }
      }

      backLayer.appendChild(svgEl("line", { class: "nb-axis", x1: -half.x, y1: 0, x2: half.x, y2: 0 }));
      backLayer.appendChild(svgEl("line", { class: "nb-axis", x1: 0, y1: -half.y, x2: 0, y2: half.y }));

      // Plain dotted rings give the scale wherever the travel rings do not already.
      var viewKm = MAP_R / scale;
      var step = niceStep(viewKm / 3);
      for (var k = 1; k <= 8; k++) {
        var ringKm = step * k;
        var rr = ringKm * scale;
        if (rr > reach || ringKm > EARTH_KM) break; // no ring is further off than the far side of the world
        if (view.located && ringKm > WALK_KM * 0.6 && ringKm < TAXI_KM * 1.6) continue;
        edge("nb-ring", null, rr, label("km" + ringKm, "nb-ring-label", null, rr, [formatRing(ringKm)], 5.2));
      }
      halos.concat(labels).forEach(function (node) {
        backLayer.appendChild(node);
      });
      view.spots = spots;

      var north = svgEl("g", { class: "nb-north", transform: "translate(" + (half.x - 22).toFixed(1) + " " + (-half.y + 24).toFixed(1) + ")", "aria-hidden": "true" });
      north.appendChild(svgEl("path", { d: "M0 -11 L5 2 L0 -1 L-5 2 Z" }));
      north.appendChild(svgEl("text", { x: 0, y: 14 }, "N"));
      backLayer.appendChild(north);
    }

    // Puts one dot or bubble where it currently is. Each keeps its place and size in km, so that a change of
    // zoom alone moves and sizes every one of them together, like a picture being enlarged.
    function place(mark, scale) {
      mark.dx = mark.cx * scale;
      mark.dy = mark.cy * scale;
      mark.dr = mark.cr * scale;
      var grow = mark.dr / mark.r;
      mark.el.setAttribute("transform", "translate(" + mark.dx.toFixed(1) + " " + mark.dy.toFixed(1) + ")" + (Math.abs(grow - 1) > 0.004 ? " scale(" + grow.toFixed(3) + ")" : ""));
      if (mark.co < 0.995) mark.el.setAttribute("opacity", Math.max(0, mark.co).toFixed(2));
      else mark.el.removeAttribute("opacity");
    }

    function paint(atRest) {
      var scale = MAP_R / view.drawKm;
      drawBack(scale, atRest);
      view.marks.forEach(function (mark) {
        place(mark, scale);
      });
      view.ghosts.forEach(function (mark) {
        place(mark, scale);
      });
      placeActive();
    }

    // The room kept clear for the visitor's own dot and the word over it.
    var YOU = { x: 0, y: -4, r: 12, fixed: true };

    // Moves a dot back inside its own travel band, if a ring there is big enough to matter.
    function bandSpot(node, scale) {
      var inner = node.band > 0 ? BANDS[node.band - 1].km * scale + 1 : 0;
      var outer = node.band < BANDS.length ? BANDS[node.band].km * scale - 1 : Infinity;
      if (inner < RING_HOLD) inner = 0;
      if (outer < RING_HOLD) outer = Infinity;
      var r = Math.sqrt(node.x * node.x + node.y * node.y);
      var want = Math.min(Math.max(r, inner), Math.max(inner, outer));
      if (r <= 0.01 || want === r) return null;
      return { x: (node.x / r) * want, y: (node.y / r) * want };
    }

    // Packs the dots and bubbles: each is drawn back towards where its places really are, and each pushes its
    // neighbours off itself, so they end up pressed edge to edge round the crowded spots and none covers another.
    function layOut(nodes, scale) {
      nodes.forEach(function (node) {
        node.r = bubbleRadius(node.items.length);
        node.homeX = node.x;
        node.homeY = node.y;
      });
      var all = view.located ? [YOU].concat(nodes) : nodes;
      for (var round = 0; round < 30; round++) {
        nodes.forEach(function (node) {
          node.x += (node.homeX - node.x) * 0.15; // the pull home
          node.y += (node.homeY - node.y) * 0.15;
        });
        relax(all, PIN_GAP, 2); // the push apart
        if (!view.located) continue;
        nodes.forEach(function (node) {
          var spot = bandSpot(node, scale);
          if (spot) {
            node.x = spot.x;
            node.y = spot.y;
          }
        });
      }
      // The last word goes to the push: whatever else gives, nothing is left covering anything.
      relax(all, PIN_GAP, 300);
      if (!view.located) return;
      // A dot that this carried over a ring goes back to its own side when there is room for it there.
      nodes.forEach(function (node) {
        var spot = bandSpot(node, scale);
        if (!spot) return;
        for (var i = 0; i < all.length; i++) {
          var other = all[i];
          if (other === node) continue;
          var gap = Math.sqrt((other.x - spot.x) * (other.x - spot.x) + (other.y - spot.y) * (other.y - spot.y)) - other.r - node.r;
          if (gap < 1) return;
        }
        node.x = spot.x;
        node.y = spot.y;
      });
    }

    function drawPin(node, scale) {
      var first = node.items[0];
      var count = node.items.length;
      var key = first.place.id;
      var cat = node.cat;
      var size = node.r;
      var ids = node.items.map(function (item) {
        return item.place.id;
      });
      var pin;
      if (node.shown) {
        var where = view.located ? formatDistance(first.km) + " " + COMPASS_WORDS[compassIndex(first.off.x, first.off.y)] : "";
        var label;
        if (count === 1) {
          label = first.place.name + ", " + CAT_NAMES[cat] + (where ? ", " + where : "");
        } else {
          label = count + " " + CAT_NAMES[cat] + " places close together" + (where ? ", about " + where : "");
        }
        pin = svgEl("g", {
          class: "nb-pin" + (count > 1 ? " is-group" : ""),
          tabindex: "-1",
          role: "button",
          "aria-label": label,
          "data-id": key,
          "data-cat": cat,
          "data-count": count,
        });
        pin.appendChild(svgEl("circle", { class: "nb-pin-hit", r: Math.max(11, size + 3) }));
      } else {
        // Past the edge of the map: drawn so that zooming out brings it into view, but not yet something to press.
        pin = svgEl("g", { class: "nb-far", "data-cat": cat, "aria-hidden": "true" });
      }
      // Shape as well as colour tells the two lists apart: food is round, coffee is square.
      if (cat === "coffee") {
        pin.appendChild(
          svgEl("rect", { class: "nb-pin-dot", x: (-size + 0.5).toFixed(1), y: (-size + 0.5).toFixed(1), width: (size * 2 - 1).toFixed(1), height: (size * 2 - 1).toFixed(1), rx: count > 1 ? 4.5 : 2.5 })
        );
      } else {
        pin.appendChild(svgEl("circle", { class: "nb-pin-dot", r: size.toFixed(1) }));
      }
      if (count > 1) pin.appendChild(svgEl("text", { class: "nb-pin-no", x: 0, y: 0 }, String(count)));
      markLayer.appendChild(pin);

      // x, y and r are where the packing put it, in SVG units at that zoom; k* is the same in km, c* is where it
      // is drawn right now and f* where its current move began; o is how solid it is.
      var mark = { key: key, x: node.x, y: node.y, r: size, el: pin, name: count === 1 ? first.place.name : count + " places", cat: cat, ids: ids, shown: node.shown };
      mark.kx = mark.cx = mark.fx = node.x / scale;
      mark.ky = mark.cy = mark.fy = node.y / scale;
      mark.kr = mark.cr = mark.fr = size / scale;
      mark.ko = mark.co = mark.fo = 1;
      mark.dx = node.x;
      mark.dy = node.y;
      mark.dr = size;
      view.marks.push(mark);
      if (!node.shown) return;

      function open(moveFocus) {
        if (count === 1) select(state.activeId === key && !moveFocus ? null : key, moveFocus);
        else selectGroup(sameGroup(ids) && !state.activeId && !moveFocus ? null : ids, moveFocus);
      }
      pin.addEventListener("click", function () {
        open(false);
      });
      pin.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          open(true);
        } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
          event.preventDefault();
          stepPin(key, 1);
        } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
          event.preventDefault();
          stepPin(key, -1);
        }
      });
      // The name shows beside a dot while the pointer or the keyboard is on it.
      function name(on) {
        return function () {
          if (on) view.hoverId = key;
          else if (view.hoverId === key) view.hoverId = null;
          paintActive();
        };
      }
      pin.addEventListener("mouseenter", name(true));
      pin.addEventListener("mouseleave", name(false));
      pin.addEventListener("focus", name(true));
      pin.addEventListener("blur", name(false));

      view.nodes.push(mark);
      ids.forEach(function (id) {
        view.pins[id] = mark; // every place leads to the dot or bubble it is drawn in
      });
    }

    function sameGroup(ids) {
      return !!state.group && state.group.length === ids.length && state.group[0] === ids[0];
    }

    // The dot or bubble holding whatever the card is showing.
    function openNode() {
      var id = state.activeId || (state.group ? state.group[0] : null);
      return id ? view.pins[id] || null : null;
    }

    /* Marks the open place with a halo, and names it or whichever dot is under the pointer. */
    function paintActive() {
      var open = openNode();
      view.nodes.forEach(function (node) {
        node.el.classList.toggle("is-active", node === open);
      });
      placeActive();
    }

    // The halo and the name follow their dot wherever it is drawn at the moment.
    function placeActive() {
      var open = openNode();
      if (open) {
        haloEl.removeAttribute("visibility");
        haloEl.setAttribute("cx", open.dx.toFixed(1));
        haloEl.setAttribute("cy", open.dy.toFixed(1));
        haloEl.setAttribute("r", (open.dr + 5).toFixed(1));
        activeLayer.setAttribute("data-cat", open.cat);
      } else {
        haloEl.setAttribute("visibility", "hidden");
      }
      var hover = view.hoverId ? view.pins[view.hoverId] : null;
      var named = hover || open;
      if (!named) {
        nameEl.setAttribute("visibility", "hidden");
        nameEl.textContent = "";
        return;
      }
      var text = named.name;
      if (!hover && state.activeId) {
        var item = findShown(state.activeId);
        if (item) text = item.place.name;
      }
      nameEl.removeAttribute("visibility");
      var above = named.dy - (named.dr + 16) > -view.half.y;
      nameEl.setAttribute("x", named.dx.toFixed(1));
      nameEl.setAttribute("y", (above ? named.dy - (named.dr + 7) : named.dy + named.dr + 15).toFixed(1));
      nameEl.setAttribute("text-anchor", named.dx > view.half.x - 70 ? "end" : named.dx < -view.half.x + 70 ? "start" : "middle");
      nameEl.textContent = shorten(text, 26);
    }

    // One dot takes part in the Tab order (the open one, else the nearest); arrow keys reach the rest.
    function setTabStop(key) {
      var open = openNode();
      var stop = key && view.pins[key] ? view.pins[key].key : open ? open.key : view.order[0];
      view.nodes.forEach(function (node) {
        node.el.setAttribute("tabindex", node.key === stop ? "0" : "-1");
      });
    }

    function stepPin(key, delta) {
      var at = view.order.indexOf(key);
      var next = view.order[Math.max(0, Math.min(view.order.length - 1, at + delta))];
      if (!next || next === key) return;
      setTabStop(next);
      if (view.pins[next].el.focus) view.pins[next].el.focus();
    }

    function renderZoom() {
      var slider = String(zoomToSlider(state.viewKm, view.maxKm));
      if (zoomRange.value !== slider) zoomRange.value = slider;
      zoomRange.setAttribute("aria-valuetext", formatRing(state.viewKm) + " across half the map");
      zoomInBtn.disabled = state.viewKm <= ZOOM_MIN_KM;
      zoomOutBtn.disabled = state.viewKm >= view.maxKm;
      var tiers = tiersEl.querySelectorAll(".nb-tier");
      for (var i = 0; i < tiers.length; i++) {
        tiers[i].setAttribute("aria-pressed", Math.abs(state.viewKm / tierZoom(i) - 1) < 0.02 ? "true" : "false");
      }
    }

    function renderTally() {
      var total = view.all.length;
      var seen = view.inView;
      var text;
      if (!total) {
        text = "Nothing saved here yet.";
      } else if (!seen && view.located) {
        text = "Nothing this close. The nearest is " + formatDistance(view.all[0].km) + " away.";
      } else if (!seen) {
        text = "No places in this view.";
      } else if (seen === total) {
        text = total === 1 ? "The only place is on the map." : "All " + total + " places are on the map.";
      } else {
        text = seen + " of " + total + " places on the map." + (state.viewKm < view.maxKm ? " Zoom out for more." : "");
      }
      tallyEl.textContent = text;
    }

    // Walk, bus or MRT, taxi: each button names a ring, shows its colour and zooms the map to it.
    function renderTiers() {
      clear(tiersEl);
      tiersEl.hidden = !view.located;
      if (!view.located) return;
      BANDS.forEach(function (band, index) {
        var button = el("button", "nb-tier");
        button.type = "button";
        button.setAttribute("data-band", band.id);
        button.setAttribute("aria-pressed", "false");
        var ring = el("span", "nb-tier-ring");
        ring.setAttribute("aria-hidden", "true");
        button.appendChild(ring);
        // The name, then how far: a narrow page shows the name alone.
        var cut = band.ring.indexOf(" \u00b7 ");
        button.appendChild(el("span", "nb-tier-name", band.ring.slice(0, cut)));
        button.appendChild(el("span", "nb-tier-more", band.ring.slice(cut)));
        button.setAttribute("aria-label", band.ring);
        button.addEventListener("click", function () {
          setZoom(tierZoom(index), GLIDE.step);
        });
        tiersEl.appendChild(button);
      });
    }

    /* ---------- zoom ---------- */

    // A zoom happens in two parts. First the picture itself glides to the zoom asked for: every dot and bubble
    // grows or shrinks and moves with it, exactly as drawn, so nothing jostles while the map is being worked.
    // Then, once the zoom has rested, the bubbles are packed for the new scale and ease over to it.
    var glide = { v: 0, rate: 0 }; // speed of the picture's zoom, and how hard it is pulled to the zoom asked for
    var ease = { from: null }; // when the bubbles last set off for new places
    var motion = { frame: 0, last: null, touched: false, inputAt: 0, zoomedAt: 0 };
    var pinch = null;
    var nextFrame =
      win.requestAnimationFrame ||
      function (fn) {
        return win.setTimeout(fn, 16);
      };

    // rate says how the picture gets there: a number glides, quicker the higher; nothing at all follows at once.
    function setZoom(km, rate) {
      var next = clampZoom(km, view.maxKm);
      if (next === state.viewKm) return;
      var lost = doc.activeElement;
      state.viewKm = next;
      glide.rate = MOTION ? rate || 0 : 0;
      motion.touched = true;
      renderZoom();
      wake();
      // A button that has just reached its limit is disabled, which would drop the keyboard focus.
      if ((lost === zoomInBtn || lost === zoomOutBtn) && lost.disabled) zoomRange.focus();
    }

    function wake() {
      if (!motion.frame) motion.frame = nextFrame(tick);
    }

    // Moves the picture's zoom towards the one asked for, as a spring that never overshoots: it gathers speed,
    // then slows into place. Says whether the picture moved.
    function stepGlide(dt) {
      if (view.drawKm === state.viewKm) {
        glide.v = 0;
        return false;
      }
      if (glide.rate) {
        var gap = Math.log(view.drawKm / state.viewKm);
        var decay = Math.exp(-glide.rate * dt);
        var pull = glide.v + glide.rate * gap;
        var left = (gap + pull * dt) * decay;
        glide.v = (glide.v - pull * glide.rate * dt) * decay;
        if (Math.abs(left) > 0.0015 || Math.abs(glide.v) > 0.02) {
          view.drawKm = state.viewKm * Math.exp(left);
          return true;
        }
      }
      view.drawKm = state.viewKm;
      glide.v = 0;
      return true;
    }

    // Packs the bubbles for the zoom asked for and sets each off from where it is drawn now.
    function repack(now) {
      var focusedId = focusedPin();
      var old = view.marks;
      var before = {};
      old.forEach(function (mark) {
        mark.heir = null;
        mark.voter = null;
        mark.ids.forEach(function (id) {
          before[id] = mark;
        });
      });
      clear(ghostLayer);
      view.ghosts = [];
      var scale = MAP_R / state.viewKm;
      buildMarks(pack(scale), scale);

      // Each new bubble descends from the old one that held most of its places; each old one hands its place
      // and size on to the descendant that took most of its own.
      var after = {};
      view.marks.forEach(function (mark) {
        var parent = null;
        var most = 0;
        mark.ids.forEach(function (id) {
          after[id] = mark;
          var was = before[id];
          if (!was) return;
          was.votes = was.voter === mark ? was.votes + 1 : 1;
          was.voter = mark;
          if (was.votes > most) {
            most = was.votes;
            parent = was;
          }
        });
        mark.parent = parent;
        mark.share = most;
        if (parent && (!parent.heir || most > parent.heir.share)) parent.heir = mark;
      });
      view.marks.forEach(function (mark) {
        var parent = mark.parent;
        mark.parent = null;
        if (parent && parent.heir === mark) {
          mark.fx = parent.cx; // carries straight on from the old bubble
          mark.fy = parent.cy;
          mark.fr = parent.cr;
          mark.fo = parent.co;
        } else if (parent) {
          mark.fx = parent.cx; // splits off: grows out from inside the old bubble
          mark.fy = parent.cy;
          mark.fr = Math.min(parent.cr, mark.kr) * 0.7;
          mark.fo = 0;
        } else {
          mark.fo = 0; // new to the map: fades in where it belongs
        }
        mark.cx = mark.fx;
        mark.cy = mark.fy;
        mark.cr = mark.fr;
        mark.co = mark.fo;
      });
      // An old bubble with no heir slips into the one that took its places, or simply fades where it is.
      old.forEach(function (mark) {
        if (mark.heir) return;
        var into = after[mark.ids[0]];
        mark.fx = mark.cx;
        mark.fy = mark.cy;
        mark.fr = mark.cr;
        mark.fo = mark.co;
        mark.kx = into ? into.kx : mark.cx;
        mark.ky = into ? into.ky : mark.cy;
        mark.kr = into ? mark.cr * 0.6 : mark.cr;
        mark.ko = 0;
        mark.slow = !into;
        mark.el.setAttribute("class", mark.el.getAttribute("class").replace("nb-pin", "nb-far").replace(" is-active", ""));
        mark.el.setAttribute("aria-hidden", "true");
        mark.el.removeAttribute("tabindex");
        mark.el.removeAttribute("role");
        mark.el.removeAttribute("data-id");
        ghostLayer.appendChild(mark.el);
        view.ghosts.push(mark);
      });
      ease.from = now;

      paintActive();
      setTabStop();
      renderTally();
      refocus(focusedId);
    }

    // Carries every bubble a little further towards its new place. Says whether any is still on its way.
    function stepEase(now) {
      if (ease.from == null) return false;
      var t = Math.min(1, Math.max(0, (now - ease.from) / EASE_MS));
      var e = 1 - Math.pow(1 - t, 3); // quick to set off, slow to arrive
      function move(mark) {
        mark.cx = mark.fx + (mark.kx - mark.fx) * e;
        mark.cy = mark.fy + (mark.ky - mark.fy) * e;
        mark.cr = mark.fr + (mark.kr - mark.fr) * e;
        mark.co = mark.fo + (mark.ko - mark.fo) * (mark.slow ? t * t * t : Math.min(1, e * 1.6));
      }
      view.marks.forEach(move);
      view.ghosts.forEach(move);
      if (t < 1) return true;
      clear(ghostLayer);
      view.ghosts = [];
      ease.from = null;
      return false;
    }

    function tick(now) {
      motion.frame = 0;
      if (typeof now !== "number") now = Date.now();
      var dt = motion.last == null ? 1 / 60 : Math.min(0.064, Math.max(0, (now - motion.last) / 1000));
      motion.last = now;

      var moved = stepGlide(dt);
      if (motion.touched) motion.inputAt = now;
      if (moved || motion.touched) motion.zoomedAt = now;
      motion.touched = false;

      var packed = false;
      // A finger can stay on a pin through a pause in a pinch.
      if (!pinch && view.layoutKm !== state.viewKm && now - motion.inputAt >= SETTLE_MS) {
        var ratio = view.layoutKm / state.viewKm;
        if (now - motion.zoomedAt >= SETTLE_MS || ratio > HOLD_IN || ratio < HOLD_OUT) {
          if (!MOTION) {
            renderMap();
            motion.last = null;
            return;
          }
          repack(now);
          packed = true;
        }
      }
      var easing = stepEase(now);
      var busy = moved || easing || (!pinch && view.layoutKm !== state.viewKm);
      paint(packed || !busy);
      if (busy) wake();
      else motion.last = null;
    }

    /* ---------- the card for one place ---------- */

    function findShown(id) {
      for (var i = 0; i < view.all.length; i++) {
        if (view.all[i].place.id === id) return view.all[i];
      }
      return null;
    }

    function cardTop(cat) {
      var top = el("div", "nb-card-top");
      var list = el("span", "nb-card-list");
      var swatch = el("span", "nb-swatch");
      swatch.setAttribute("aria-hidden", "true");
      list.appendChild(swatch);
      list.appendChild(el("span", null, CAT_NAMES[cat]));
      top.appendChild(list);
      var close = el("button", "nb-card-close");
      close.type = "button";
      close.setAttribute("aria-label", "Close");
      var cross = el("i", "fa-solid fa-xmark");
      cross.setAttribute("aria-hidden", "true");
      close.appendChild(cross);
      close.addEventListener("click", function () {
        closeCard(true);
      });
      top.appendChild(close);
      return top;
    }

    function renderCard() {
      clear(cardEl);
      var item = state.activeId ? findShown(state.activeId) : null;
      var group = (state.group || []).map(findShown).filter(Boolean);
      if (!item && group.length < 2) {
        cardEl.hidden = true;
        cardEl.removeAttribute("data-cat");
        return;
      }
      cardEl.hidden = false;
      cardEl.scrollTop = 0;
      if (item) placeCard(item, group);
      else groupCard(group);
    }

    /* A bubble's card: the places merged into it, nearest first, each one a way into its own card. */
    function groupCard(group) {
      var cat = group[0].place.cat;
      cardEl.setAttribute("data-cat", cat);
      cardEl.appendChild(cardTop(cat));
      cardEl.appendChild(el("h2", "nb-card-name", group.length + " places here"));
      if (view.located) {
        var near = formatDistance(group[0].km);
        var far = formatDistance(group[group.length - 1].km);
        var span = (near === far ? near : near + " to " + far) + " " + COMPASS_WORDS[compassIndex(group[0].off.x, group[0].off.y)];
        cardEl.appendChild(el("p", "nb-card-dist", span));
      }
      var list = el("ul", "nb-group");
      group.forEach(function (item) {
        var row = el("li");
        var button = el("button", "nb-group-row");
        button.type = "button";
        button.setAttribute("data-id", item.place.id);
        button.appendChild(el("span", "nb-group-name", item.place.name));
        if (view.located) button.appendChild(el("span", "nb-group-km", formatDistance(item.km)));
        button.addEventListener("click", function () {
          state.activeId = item.place.id;
          renderCard();
          paintActive();
          cardEl.focus({ preventScroll: true });
        });
        row.appendChild(button);
        list.appendChild(row);
      });
      cardEl.appendChild(list);
    }

    function placeCard(item, group) {
      var p = item.place;
      cardEl.setAttribute("data-cat", p.cat);
      cardEl.appendChild(cardTop(p.cat));
      if (group.length > 1 && state.group.indexOf(p.id) !== -1) {
        var back = el("button", "nb-card-back");
        back.type = "button";
        var chevron = el("i", "fa-solid fa-arrow-left");
        chevron.setAttribute("aria-hidden", "true");
        back.appendChild(chevron);
        back.appendChild(el("span", null, "All " + group.length + " here"));
        back.addEventListener("click", function () {
          state.activeId = null;
          renderCard();
          paintActive();
          cardEl.focus({ preventScroll: true });
        });
        cardEl.appendChild(back);
      }

      cardEl.appendChild(el("h2", "nb-card-name", p.name));
      var tags = p.tags.length ? p.tags : p.type ? [p.type] : [];
      if (tags.length) cardEl.appendChild(el("p", "nb-tags", tags.join(" · ")));
      if (view.located) {
        var band = bandIndex(item.km);
        var how = band === 0 ? "about " + walkMinutes(item.km) + " min on foot" : band === 1 ? "a bus or MRT ride" : band === 2 ? "a taxi ride" : "";
        var dist = formatDistance(item.km) + " " + COMPASS_WORDS[compassIndex(item.off.x, item.off.y)];
        var line = el("p", "nb-card-dist", how ? dist + " · " + how : dist);
        if (band < BANDS.length) line.setAttribute("data-band", BANDS[band].id);
        cardEl.appendChild(line);
      }
      if (p.desc) cardEl.appendChild(el("p", "nb-desc", p.desc));
      if (p.note) cardEl.appendChild(el("p", "nb-note", p.note));
      var facts = [];
      if (p.tags.length && p.type) facts.push(p.type);
      if (p.price) facts.push(p.price);
      if (ratingText(p)) facts.push(ratingText(p));
      if (facts.length) cardEl.appendChild(el("p", "nb-facts", facts.join(" · ")));
      if (p.address) cardEl.appendChild(el("p", "nb-facts", p.address));
      if (p.paused) cardEl.appendChild(el("p", "nb-flag", "Temporarily closed when I last checked."));
      if (p.approx) cardEl.appendChild(el("p", "nb-flag", "The dot is approximate: it marks " + p.approx + "."));
      var link = el("a", "nb-link");
      link.href = mapsUrl(p);
      link.target = "_blank";
      link.rel = "noopener";
      link.appendChild(el("span", null, "Open in Google Maps"));
      var arrow = el("i", "fa-solid fa-arrow-up-right-from-square");
      arrow.setAttribute("aria-hidden", "true");
      link.appendChild(arrow);
      cardEl.appendChild(link);
    }

    function showCard(moveFocus) {
      renderCard();
      paintActive();
      setTabStop();
      if (moveFocus && !cardEl.hidden) cardEl.focus({ preventScroll: true });
    }

    // Opens the card for one place picked straight off the map, or closes it when id is null.
    function select(id, moveFocus) {
      state.activeId = id || null;
      state.group = null;
      showCard(moveFocus);
    }

    // Opens the card for a bubble of several places.
    function selectGroup(ids, moveFocus) {
      state.activeId = null;
      state.group = ids && ids.length ? ids.slice() : null;
      showCard(moveFocus);
    }

    function closeCard(refocus) {
      var node = openNode();
      select(null, false);
      if (refocus && node && node.el.focus) node.el.focus();
    }

    /* ---------- the two lists: a colour key that also switches each one on and off ---------- */

    function renderKeys() {
      keys.forEach(function (key) {
        var cat = key.getAttribute("data-cat");
        var total = places[cat].length;
        key.setAttribute("aria-pressed", state.on[cat] ? "true" : "false");
        var count = key.querySelector(".nb-count");
        if (count) count.textContent = String(total);
        key.hidden = !total; // a list with nothing in it yet does not get a key
      });
    }

    function writeHash() {
      if (!win.history || !win.history.replaceState) return;
      var only = state.on.food && state.on.coffee ? "" : state.on.coffee ? "coffee" : "food";
      try {
        win.history.replaceState(null, "", only ? "#" + only : win.location.pathname + win.location.search);
      } catch (e) {
        /* the map still switches; only the shareable link is lost */
      }
    }

    function toggleCat(cat, fromUser) {
      if (CATS.indexOf(cat) === -1) return;
      var other = cat === "food" ? "coffee" : "food";
      if (state.on[cat] && !state.on[other]) {
        // Switching off the only list showing would leave nothing, so swap to the other one instead.
        if (!places[other].length) return;
        state.on[other] = true;
      }
      state.on[cat] = !state.on[cat];
      var openId = state.activeId || (state.group ? state.group[0] : null);
      if (openId && !state.on[openId.split("-")[0]]) {
        state.activeId = null;
        state.group = null;
      }
      // The zoom stays where the visitor left it, unless the centre itself moves with the lists showing.
      refresh(!view.located);
      if (fromUser) writeHash();
    }

    function refresh(refit) {
      compute();
      if (refit) fitZoom();
      else state.viewKm = clampZoom(state.viewKm, view.maxKm); // fewer places showing may mean a nearer limit
      renderKeys();
      renderStatus();
      renderTiers();
      renderMap();
      renderCard();
    }

    /* ---------- location ---------- */

    function locate() {
      if (!nav.geolocation) {
        state.error = "unsupported";
        renderStatus();
        return;
      }
      state.locating = true;
      renderStatus();
      nav.geolocation.getCurrentPosition(
        function (pos) {
          state.locating = false;
          state.error = null;
          state.user = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy || 0 };
          refresh(true);
        },
        function (err) {
          state.locating = false;
          state.error = err && err.code === 1 ? "denied" : "failed";
          renderStatus();
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
      );
    }

    /* ---------- wiring ---------- */

    keys.forEach(function (key) {
      key.addEventListener("click", function () {
        toggleCat(key.getAttribute("data-cat"), true);
      });
    });

    locateBtn.addEventListener("click", locate);

    zoomInBtn.addEventListener("click", function () {
      setZoom(state.viewKm / ZOOM_STEP, GLIDE.step);
    });
    zoomOutBtn.addEventListener("click", function () {
      setZoom(state.viewKm * ZOOM_STEP, GLIDE.step);
    });
    zoomRange.addEventListener("input", function () {
      setZoom(sliderToZoom(Number(zoomRange.value), view.maxKm), GLIDE.wheel);
    });

    function inCard(event) {
      var target = event.target;
      return !!(target && target.closest && target.closest(".nb-card"));
    }

    // The page is pinned to the window, so the wheel is free to zoom the map. Ctrl or Cmd with the wheel is
    // what a trackpad pinch sends. If the window is too short to pin the page, a plain wheel scrolls it instead.
    mapEl.addEventListener(
      "wheel",
      function (event) {
        if (inCard(event)) return; // the card scrolls its own text
        var pinching = event.ctrlKey || event.metaKey;
        if (!pinching && !state.fixed) return;
        event.preventDefault();
        var delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
        delta = Math.max(-100, Math.min(100, delta));
        setZoom(state.viewKm * Math.exp(delta * (pinching ? 0.01 : 0.004)), pinching ? GLIDE.pinch : GLIDE.wheel);
      },
      { passive: false }
    );

    // Two fingers on a touch screen.
    var gestureKm = null;
    function spread(touches) {
      var dx = touches[0].clientX - touches[1].clientX;
      var dy = touches[0].clientY - touches[1].clientY;
      return Math.sqrt(dx * dx + dy * dy);
    }
    mapEl.addEventListener(
      "touchstart",
      function (event) {
        if (event.touches && event.touches.length === 2 && !inCard(event)) {
          pinch = { gap: spread(event.touches), km: state.viewKm };
          gestureKm = null;
        } else {
          finishPinch();
        }
      },
      { passive: true }
    );
    mapEl.addEventListener(
      "touchmove",
      function (event) {
        if (!pinch || !event.touches || event.touches.length !== 2) return;
        event.preventDefault();
        var gap = spread(event.touches);
        if (gap > 0 && pinch.gap > 0) setZoom((pinch.km * pinch.gap) / gap);
      },
      { passive: false }
    );
    function finishPinch() {
      if (!pinch) return;
      pinch = null;
      if (view.layoutKm !== state.viewKm) wake();
    }
    mapEl.addEventListener("touchend", function (event) {
      if (!event.touches || event.touches.length < 2) finishPinch();
    });
    mapEl.addEventListener("touchcancel", finishPinch);

    // Safari gestures can drive trackpad zoom. On touch screens the touch events drive it.
    mapEl.addEventListener("gesturestart", function (event) {
      event.preventDefault();
      gestureKm = pinch ? null : state.viewKm;
    });
    mapEl.addEventListener("gesturechange", function (event) {
      event.preventDefault();
      if (gestureKm != null && event.scale > 0) setZoom(gestureKm / event.scale);
    });
    mapEl.addEventListener("gestureend", function () {
      gestureKm = null;
    });

    // A double click on the map itself zooms in a step.
    svg.addEventListener("dblclick", function (event) {
      var target = event.target;
      if (target && target.closest && target.closest(".nb-pin")) return;
      event.preventDefault();
      setZoom(state.viewKm / ZOOM_STEP, GLIDE.step);
    });

    mapEl.addEventListener("keydown", function (event) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "+" || event.key === "=") setZoom(state.viewKm / ZOOM_STEP, GLIDE.step);
      else if (event.key === "-" || event.key === "_") setZoom(state.viewKm * ZOOM_STEP, GLIDE.step);
    });

    // A click on the map itself, not on a dot, puts the card away.
    svg.addEventListener("click", function (event) {
      var target = event.target;
      if (target && target.closest && target.closest(".nb-pin")) return;
      if (state.activeId || state.group) closeCard(false);
    });
    rootEl.addEventListener("keydown", function (event) {
      if (event.key !== "Escape" || (!state.activeId && !state.group)) return;
      closeCard(true);
    });

    /* ---------- a page that does not scroll ---------- */

    // The map takes all the height between the rows above it and the footer, and the page is pinned in place,
    // so every wheel turn and drag goes to the map. Measured rather than assumed, because the rows above wrap.
    function fitPage() {
      var root = doc.documentElement;
      var height = win.innerHeight || root.clientHeight || 0;
      var rect = mapEl.getBoundingClientRect ? mapEl.getBoundingClientRect() : null;
      if (!height || !rect || !rect.width) {
        onResize(); // nothing is laid out, so there is nothing to measure
        return;
      }
      var top = rect.top + (win.pageYOffset || 0);
      var floor = height;
      var footer = doc.querySelector("footer.fixed-bottom");
      if (footer) {
        var edge = footer.getBoundingClientRect();
        if (edge.height && edge.top > 0 && edge.top < height) floor = edge.top;
      }
      var room = Math.floor(floor - top - PAGE_GAP);
      state.fixed = room >= MAP_MIN_PX;
      if (state.fixed) {
        mapEl.style.height = room + "px";
        root.classList.add("nb-fixed");
        if (win.pageYOffset) win.scrollTo(0, 0);
      } else {
        mapEl.style.height = "";
        root.classList.remove("nb-fixed");
      }
      onResize();
    }

    // The drawing follows the shape of its box: wide on a desktop, tall on a phone.
    function onResize() {
      var half = viewHalf();
      if (Math.abs(half.x - view.half.x) > 0.5 || Math.abs(half.y - view.half.y) > 0.5) renderMap();
    }
    if (win.ResizeObserver) {
      new win.ResizeObserver(onResize).observe(mapEl);
      if (topEl) new win.ResizeObserver(fitPage).observe(topEl); // the rows above the map grew or shrank
    }
    win.addEventListener("resize", fitPage);
    win.addEventListener("load", fitPage);

    // #coffee or #food opens the page on that list alone.
    var hash = (win.location.hash || "").replace("#", "");
    if (CATS.indexOf(hash) !== -1 && places[hash].length) {
      CATS.forEach(function (cat) {
        state.on[cat] = cat === hash;
      });
    }
    CATS.forEach(function (cat) {
      if (!places[cat].length) state.on[cat] = false;
    });
    if (!state.on.food && !state.on.coffee) state.on.food = true;

    rootEl.classList.add("is-ready");
    refresh(true);
    fitPage();

    // Ask straight away only when the visitor has already said yes to this site; otherwise wait for the button.
    if (nav.geolocation && nav.permissions && nav.permissions.query) {
      try {
        nav.permissions.query({ name: "geolocation" }).then(
          function (result) {
            if (result && result.state === "granted") locate();
          },
          function () {}
        );
      } catch (e) {
        /* older browsers: the button still works */
      }
    }

    // Wording is measured to fit its ring, so measure again once the page's own font has arrived.
    if (doc.fonts && doc.fonts.ready && doc.fonts.ready.then) {
      doc.fonts.ready.then(function () {
        widths = {};
        paint(!motion.frame);
      });
    }

    return { state: state, view: view, locate: locate, toggleCat: toggleCat, setZoom: setZoom, select: select, fitPage: fitPage };
  }

  var api = {
    init: init,
    distanceKm: distanceKm,
    offsetKm: offsetKm,
    compassIndex: compassIndex,
    formatDistance: formatDistance,
    formatRing: formatRing,
    niceStep: niceStep,
    clampZoom: clampZoom,
    zoomToSlider: zoomToSlider,
    sliderToZoom: sliderToZoom,
    zoomLimit: zoomLimit,
    fitViewKm: fitViewKm,
    ringSpot: ringSpot,
    ringAt: ringAt,
    ringArc: ringArc,
    densestCenter: densestCenter,
    relax: relax,
    gather: gather,
    foldCrowded: foldCrowded,
    bubbleRadius: bubbleRadius,
    normalise: normalise,
    mapsUrl: mapsUrl,
    ratingText: ratingText,
    walkMinutes: walkMinutes,
    bandIndex: bandIndex,
    BANDS: BANDS,
    tierZoom: tierZoom,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () {
        init(document);
      });
    } else {
      init(document);
    }
  }
})();
