/* SPDX-License-Identifier: GPL-3.0-or-later
 * Adapter for validated Custom component data. Opera Presto / ES5.
 * Each painted gauge retains one completed frame and one decode in flight.
 */
(function (W) {
    'use strict';
    var own = Object.prototype.hasOwnProperty,
        reducedMotion = W.matchMedia ? W.matchMedia('(prefers-reduced-motion: reduce)') : null;
    function reading(props, name) { return name === 'component' ? props.defaultReading : name; }
    function finite(n) { return typeof n === 'number' && isFinite(n); }
    function prepare(input, box) {
        var design = { artboard: input.artboard, props: input.props, layers: [] }, keys = [], binding = {}, flash = [],
            scale = Math.min(1, box.w / input.artboard.width, box.h / input.artboard.height),
            width = Math.max(1, Math.round(input.artboard.width * scale)), height = Math.max(1, Math.round(input.artboard.height * scale)),
            image = null, pending = false, failed = false, dirty = false, flashing = false, revision = 0,
            updated = -Infinity, requested = null, i, layer, k, source, trigger, current;
        function remember(key) {
            if (key && key !== 'none' && !own.call(binding, key)) { binding[key] = true; keys.push(key); }
        }
        for (i = 0; i < input.layers.length; i++) {
            layer = input.layers[i];
            if (layer.hidden) continue;
            if (layer.type === 'image') {
                current = {};
                for (k in layer) if (own.call(layer, k)) current[k] = layer[k];
                current.data = (W.MeterCustomImages || {})[layer.data];
                if (!current.data) continue;
                layer = current;
            }
            design.layers.push(layer);
            source = reading(design.props, layer.reading);
            remember(source);
            if (layer.type === 'text' && layer.textThresholds.length)
                remember(layer.colorReading === 'same' ? source : reading(design.props, layer.colorReading));
            if (layer.flash) {
                trigger = layer.flash.reading === 'layer' ? source : reading(design.props, layer.flash.reading);
                if (trigger && trigger !== 'none') flash.push([trigger, layer.flash]);
            }
        }
        function update(state) {
            var i, value, rule, phase, signature = [], node, next, geometry = W.MeterComponentGeometry;
            flashing = false;
            for (i = 0; (!reducedMotion || !reducedMotion.matches) && i < flash.length; i++) {
                value = state[flash[i][0]];
                rule = flash[i][1];
                if (finite(value) && (rule.direction === 'above' ? value >= rule.threshold : value <= rule.threshold)) {
                    flashing = true;
                    break;
                }
            }
            // If no rule is active, render the steady state and keep that frame cached.
            phase = flashing ? Math.floor(state.time * 6 + 1e-8) % 12 : null;
            for (i = 0; i < keys.length; i++) signature.push(state[keys[i]]);
            for (i = 0; i < flash.length; i++)
                signature.push(geometry.flashPaint(flash[i][1], state[flash[i][0]], phase));
            signature = JSON.stringify(signature);
            if (pending || signature === requested) return revision;
            if (state.time - updated < .10 && state.time >= updated) {
                // The app may skip frames when the car is stationary. Try again after the rate limit.
                dirty = true;
                return revision;
            }
            updated = state.time;
            requested = signature;
            pending = true;
            function settled(result) {
                image = result;
                failed = !result;
                pending = false;
                dirty = true;
                revision++;
            }
            try {
                node = geometry.draw(design, state, width, height, phase);
                next = new Image();
                next.onload = function () { settled(next); };
                next.onerror = function () { settled(null); };
                next.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(node));
            } catch (e) { settled(null); }
            return revision;
        }
        function draw(c) {
            var scale;
            dirty = false;
            if (image) {
                scale = Math.min(box.w / width, box.h / height);
                try {
                    c.drawImage(image, box.x + (box.w - width * scale) / 2,
                        box.y + (box.h - height * scale) / 2, width * scale, height * scale);
                    return;
                } catch (e) { image = null; failed = true; }
            }
            if (failed) {
                c.save();
                c.fillStyle = '#ffba55';
                c.font = 'bold 14px Arial';
                c.textAlign = 'center';
                c.textBaseline = 'middle';
                c.fillText('GAUGE UNAVAILABLE', box.x + box.w / 2, box.y + box.h / 2, box.w);
                c.restore();
            }
        }
        return { update: update, draw: draw, animating: function () { return dirty || flashing; } };
    }
    W.MeterComponentRuntime = { prepare: prepare };
})(window);
