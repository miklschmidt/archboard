//! A complete architecture drawing painted. Placement, wrapping and routing
//! are already settled; the atlas comes from the same boxes.

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::drawing::Painted;
use crate::geometry::{Rect, curve_bounds, inflate, union};
use crate::js;
use crate::paint::Ctx;
use crate::paint::build::{Items, lines};
use crate::paint::crossings::{
    Cutout, Masks, crossing_cutouts, crossing_masks, label_cutouts, trunk_cutouts,
};
use crate::paint::door::{door_colours, door_shadow, paint_door};
use crate::paint::edge_line::{
    arrowhead_reach, label_shadow, line_ink, paint_edge_line, paint_edge_words,
};
use crate::paint::edge_tab::{paint_measured_frame, paint_measured_header};
use crate::paint::far_card::Part;
use crate::paint::finish::finish_definitions;
use crate::paint::flowchart_shapes::FlowchartShapes;
use crate::paint::heads::IMPRINT_REACH;
use crate::paint::junctions::junction_marks;
use crate::paint::measured_cards::paint_measured_card;
use crate::paint::page::{PaintedPage, atlas_boxes, canvas_for, shifted};
use crate::paint::palette::Palette;
use crate::paint::ports::{Port, PortPlan, Ports, ends_in_port, port_plan, ports_of, ride_into};
use crate::paint::shared_ink::{one_ink, outranks};
use crate::paint::slab::{Lift, shadow_under};
use crate::paint::standing::{Standings, Unsettled, marked_box};
use crate::paint::styles::{head_of, quietened, relationship_ink, stroke_width};
use crate::paint::traffic::{TrafficLine, paint_traffic};
use crate::paint::{Edge, Node};
use crate::request::{LineAppearance, NodeAppearance, Standing};
use crate::scene::{Atlas, Colour, Definition, Item, SubjectKind};
use crate::sizes::{DIAGRAM_MARGIN, SLAB_RADIUS};

/// The air an imprint keeps from the end of another line on its edge.
const IMPRINT_AIR: f64 = 2.0;

/// Boxes by subject id, in the order they were found.
type Boxed<'edge> = Vec<(&'edge str, Rect)>;

/// Each line's inked box, and each of its words' box.
fn line_boxes(drawing: &Painted) -> (Boxed<'_>, Boxed<'_>) {
    let edges = &drawing.bridged.edges;
    let inked = edges
        .iter()
        .map(|routed| {
            (
                routed.edge.id.as_str(),
                inflate(
                    curve_bounds(&routed.curve),
                    stroke_width(routed.edge.emphasis) / 2.0,
                ),
            )
        })
        .collect();
    let labelled = edges
        .iter()
        .filter_map(|routed| {
            routed
                .label
                .as_ref()
                .map(|label| (routed.edge.id.as_str(), label.bounds))
        })
        .collect();
    (inked, labelled)
}

/// What the page must hold of a drawing.
fn extent_of(drawing: &Painted, standings: &Standings, unsettled: &Unsettled) -> Option<Rect> {
    let (inked, labelled) = line_boxes(drawing);
    let mut boxes: Vec<Rect> = drawing
        .drawing
        .cards
        .iter()
        .chain(&drawing.drawing.containers)
        .map(|node| {
            let id = &node.measured.node.id;
            marked_box(node.bounds, standings.of(id), unsettled.of(id))
        })
        .collect();
    boxes.extend(inked.iter().chain(&labelled).map(|(_, rect)| *rect));
    union(boxes)
}

/// What an architecture is painted with besides its drawing.
pub(super) struct Vocabulary<'a> {
    pub appearances: &'a BTreeMap<String, NodeAppearance>,
    pub lines: &'a BTreeMap<String, LineAppearance>,
    /// The lines that are flow steps drawn on the picture.
    pub steps: HashSet<&'a str>,
}

/// The drawing a page is fitted to and how its subjects stand for the marks it
/// holds, and, on a flowchart, the shapes its cards are drawn as.
pub(super) struct HeldPage<'a> {
    pub drawing: &'a Painted,
    pub standings: &'a Standings,
    pub shapes: Option<&'a FlowchartShapes<'a>>,
}

/// Some definitions laid among the layers that refer to them; nothing when there are none.
fn definitions(definitions: Vec<Definition>) -> Items {
    if definitions.is_empty() {
        Items::new()
    } else {
        vec![Item::Definitions { definitions }]
    }
}

/// Two numbers in ascending order, a number that is not one tied with every other.
fn ascending(a: f64, b: f64) -> std::cmp::Ordering {
    a.partial_cmp(&b).unwrap_or(std::cmp::Ordering::Equal)
}

/// The line appearance of a relationship.
fn look_of<'a>(vocabulary: &'a Vocabulary<'_>, id: &str) -> &'a LineAppearance {
    vocabulary
        .lines
        .get(id)
        .unwrap_or_else(|| panic!("no line appearance for {id}"))
}

/// One architecture being painted: its drawing, what it is painted with, and
/// what its layers share: the masks that hide crossings, and the ports with
/// the plan of how they are drawn.
struct Painting<'p> {
    ctx: &'p Ctx<'p>,
    drawing: &'p Painted,
    palette: &'p Palette,
    standings: &'p Standings,
    unsettled: &'p Unsettled,
    vocabulary: &'p Vocabulary<'p>,
    page: &'p HeldPage<'p>,
    masks: Masks,
    ports: Ports,
    plan: PortPlan,
}

/// The order a page draws its boxes in: containers by depth, then cards.
struct Stacked<'p> {
    containers: Vec<&'p Node>,
    cards: Vec<&'p Node>,
}

impl<'p> Stacked<'p> {
    /// A drawing's boxes in the order they are painted: containers shallowest
    /// first, then the picture's order, and cards in the picture's order.
    fn of(drawing: &'p Painted) -> Stacked<'p> {
        let mut containers: Vec<&Node> = drawing.drawing.containers.iter().collect();
        containers.sort_by(|a, b| {
            ascending(a.depth, b.depth)
                .then_with(|| ascending(a.measured.node.order, b.measured.node.order))
        });
        let mut cards: Vec<&Node> = drawing.drawing.cards.iter().collect();
        cards.sort_by(|a, b| ascending(a.measured.node.order, b.measured.node.order));
        Stacked { containers, cards }
    }
}

impl<'p> Painting<'p> {
    /// Read what every layer shares: the masks that cut lines where they cross or
    /// meet a label, and the ports of the cards neither removed nor drawn as shapes.
    fn new(
        ctx: &'p Ctx<'p>,
        drawing: &'p Painted,
        palette: &'p Palette,
        (standings, unsettled): (&'p Standings, &'p Unsettled),
        vocabulary: &'p Vocabulary<'p>,
        page: &'p HeldPage<'p>,
    ) -> Painting<'p> {
        let edges = &drawing.bridged.edges;
        let removed = |id: &str| standings.of(id) == Some(Standing::Removed);
        let mut cutouts: Vec<Cutout> = crossing_cutouts(edges, &drawing.bridged.bridges);
        cutouts.extend(trunk_cutouts(edges));
        let see_through: Vec<Rect> = edges
            .iter()
            .filter(|routed| removed(&routed.edge.id))
            .filter_map(|routed| routed.label.as_ref().map(|label| label.bounds))
            .collect();
        cutouts.extend(label_cutouts(edges, &see_through));
        let masks = crossing_masks(edges, cutouts);
        let shaped = |id: &str| page.shapes.is_some_and(|shapes| shapes.has(id));
        let doors: HashSet<&str> = (drawing.drawing.cards.iter())
            .filter(|card| card.measured.node.door.is_some())
            .map(|card| card.measured.node.id.as_str())
            .collect();
        let ports = ports_of(&drawing.drawing.cards, edges, &|id| {
            !removed(id) && !shaped(id) && !doors.contains(id)
        });
        let plan = port_plan(&ports, edges);
        Painting {
            ctx,
            drawing,
            palette,
            standings,
            unsettled,
            vocabulary,
            page,
            masks,
            ports,
            plan,
        }
    }

    /// Whether the comparison removes a subject.
    fn removed(&self, id: &str) -> bool {
        self.standings.of(id) == Some(Standing::Removed)
    }

    /// How a part looks. Every part drawn has an appearance, so a missing one is a broken request.
    fn appearance_of(&self, id: &str) -> &'p NodeAppearance {
        self.vocabulary
            .appearances
            .get(id)
            .unwrap_or_else(|| panic!("no appearance for {id}"))
    }

    /// The shapes that draw a card of its own, if the card is one of theirs.
    fn shapes_of(&self, id: &str) -> Option<&'p FlowchartShapes<'p>> {
        self.page.shapes.filter(|shapes| shapes.has(id))
    }

    /// The traffic a relationship carries, as the traffic painter reads it:
    /// none on a removed line.
    fn traffic_line(&self, routed: &'p Edge) -> Option<TrafficLine<'p>> {
        let edge = &routed.edge;
        let traffic = edge.traffic.filter(|_| !self.removed(&edge.id))?;
        let appearance = look_of(self.vocabulary, &edge.id);
        let into_ports = self.ports.of_edge(&edge.id);
        let head_reach = head_of(appearance.arrowhead)
            .filter(|_| !ends_in_port(&routed.curve, &into_ports))
            .map_or(0.0, arrowhead_reach);
        Some(TrafficLine {
            routed,
            traffic,
            head_reach,
            into: ride_into(&routed.curve, &into_ports),
            ink: quietened(
                &relationship_ink(self.palette, self.standings.of(&edge.id), appearance),
                self.palette,
                edge.emphasis,
            ),
            line_width: stroke_width(edge.emphasis),
        })
    }

    /// The clips of the cards a port's well cuts into.
    fn cuts(&self) -> Items {
        definitions(
            self.plan
                .cuts
                .iter()
                .cloned()
                .map(Definition::Clip)
                .collect(),
        )
    }

    /// A container's tray, before anything inside it.
    fn frame(&self, held: &Node) -> Items {
        let id = &held.measured.node.id;
        paint_measured_frame(
            self.ctx,
            held,
            self.palette,
            self.standings.of(id),
            self.appearance_of(id),
        )
    }

    /// The shadow under a card: its shape's own, or the slab's.
    fn card_shadow(&self, card: &Node) -> Items {
        let id = &card.measured.node.id;
        if card.measured.node.door.is_some() {
            return door_shadow(id, card.bounds, self.palette, self.standings.of(id));
        }
        let standing = self.standings.of(id);
        match self.shapes_of(id) {
            Some(shapes) => shapes.shadow(card, standing),
            None => shadow_under(
                id,
                card.bounds,
                SLAB_RADIUS,
                Lift::Card,
                self.palette,
                standing,
                None,
            ),
        }
    }

    /// A relationship's line, with the ports it runs into and the masks that cut it.
    fn edge_line(&self, index: usize, routed: &Edge) -> Items {
        let id = &routed.edge.id;
        let slots: Vec<(Port, bool)> = self
            .ports
            .by_edge
            .get(id)
            .map(Vec::as_slice)
            .unwrap_or_default()
            .iter()
            .map(|index| {
                (
                    self.ports.all[*index],
                    self.plan.wells.get(index) == Some(id),
                )
            })
            .collect();
        paint_edge_line(
            routed,
            self.palette,
            self.standings.of(id),
            look_of(self.vocabulary, id),
            self.masks.masks.get(id),
            self.vocabulary.steps.contains(id.as_str()),
            (&slots, self.imprint_reach(index)),
        )
    }

    /// How far a mutation's imprint may reach along its target's edge to
    /// either side of its tip: its share of the edge, half the way to the
    /// nearest end of another line, less a little air.
    /// At a shared tip only the route that draws the arrowhead gets the
    /// imprint. Its peers leave it the same room as a solitary head.
    fn imprint_reach(&self, index: usize) -> f64 {
        let edges = &self.drawing.bridged.edges;
        let routed = &edges[index];
        let tip = routed.curve.end();
        let distance = |end: crate::geometry::Point| js::hypot(end.x - tip.x, end.y - tip.y);
        let mut nearest = f64::INFINITY;
        for (i, other) in edges.iter().enumerate() {
            if i == index {
                continue;
            }
            nearest = nearest.min(distance(other.curve.from));
            let end = other.curve.end();
            if end == tip && one_ink(routed, other) && outranks(edges, index, i) {
                continue;
            }
            nearest = nearest.min(distance(end));
        }
        (nearest / 2.0 - IMPRINT_AIR).clamp(0.0, IMPRINT_REACH)
    }

    /// The marks where lines join, each in its line's ink, removed lines left out.
    fn junctions(&self) -> Items {
        let joined: Vec<(&Edge, Colour)> = self
            .drawing
            .drawing
            .edges
            .iter()
            .filter(|routed| !self.removed(&routed.edge.id))
            .map(|routed| {
                let edge = &routed.edge;
                let ink = line_ink(
                    self.palette,
                    self.standings.of(&edge.id),
                    look_of(self.vocabulary, &edge.id),
                    edge.emphasis,
                );
                (routed, ink)
            })
            .collect();
        junction_marks(&joined)
    }

    /// A card: its shape when it is drawn as one, else its slab with its words,
    /// clipped where a port's well cuts into it.
    fn card(&self, card: &Node) -> Items {
        let id = &card.measured.node.id;
        let (standing, unsettled) = (self.standings.of(id), self.unsettled.of(id));
        if let Some(shapes) = self.shapes_of(id) {
            return shapes.paint(card, standing, unsettled);
        }
        // A flowchart's cards are its steps.
        let kind = if self.page.shapes.is_some() {
            SubjectKind::Step
        } else {
            SubjectKind::Node
        };
        let part = Part {
            kind,
            node: &card.measured.node,
            rect: card.bounds,
            appearance: self.appearance_of(id),
            standing,
            unsettled,
        };
        if let Some(way) = card.measured.node.door {
            return paint_door(self.ctx, card, way, &part, self.palette);
        }
        let cut = self.plan.cut_of(id);
        paint_measured_card(self.ctx, card, &part, self.palette, cut)
    }

    /// A relationship's words on their plate.
    fn edge_words(&self, routed: &Edge) -> Items {
        let id = &routed.edge.id;
        paint_edge_words(
            routed,
            self.palette,
            self.standings.of(id),
            self.unsettled.of(id),
            self.vocabulary.steps.contains(id.as_str()),
        )
    }

    /// A container's edge tab, painted over its contents.
    fn header(&self, held: &Node) -> Items {
        let id = &held.measured.node.id;
        paint_measured_header(
            self.ctx,
            held,
            self.palette,
            self.standings.of(id),
            self.unsettled.of(id),
            self.appearance_of(id),
        )
    }

    /// The bright finishes the picture's doors and tags are drawn in.
    fn finishes(&self) -> Vec<Definition> {
        let cards = self.drawing.drawing.cards.iter();
        let doors = cards
            .clone()
            .filter(|card| card.measured.node.door.is_some());
        let tagged = cards.flat_map(|card| &self.appearance_of(&card.measured.node.id).tags);
        let doors = door_colours(doors.map(|card| self.appearance_of(&card.measured.node.id)));
        finish_definitions(doors.chain(tagged.map(|tag| Some(tag.color))))
    }

    /// Every layer of the picture, bottom to top.
    fn layers(&self, stacked: &Stacked<'_>, traffic: &HashMap<String, Items>) -> Vec<Items> {
        let edges = &self.drawing.bridged.edges;
        let mut painted: Vec<Items> = vec![
            definitions(self.masks.definitions.clone()),
            self.cuts(),
            definitions(self.finishes()),
        ];
        painted.extend(stacked.containers.iter().map(|held| self.frame(held)));
        painted.extend(stacked.cards.iter().map(|card| self.card_shadow(card)));
        painted.extend(
            edges.iter().map(|routed| {
                label_shadow(routed, self.palette, self.standings.of(&routed.edge.id))
            }),
        );
        painted.extend(
            edges
                .iter()
                .enumerate()
                .map(|(index, routed)| self.edge_line(index, routed)),
        );
        painted.push(self.junctions());
        painted.extend(
            edges
                .iter()
                .map(|routed| traffic.get(&routed.edge.id).cloned().unwrap_or_default()),
        );
        painted.extend(stacked.cards.iter().map(|card| self.card(card)));
        painted.extend(edges.iter().map(|routed| self.edge_words(routed)));
        painted.extend(stacked.containers.iter().map(|held| self.header(held)));
        painted
    }
}

/// The final drawing painted, with the atlas from the same boxes.
pub(super) fn paint_architecture(
    ctx: &Ctx<'_>,
    drawing: &Painted,
    palette: &Palette,
    standings: &Standings,
    unsettled: &Unsettled,
    vocabulary: &Vocabulary<'_>,
    page: &HeldPage<'_>,
) -> PaintedPage {
    let painting = Painting::new(
        ctx,
        drawing,
        palette,
        (standings, unsettled),
        vocabulary,
        page,
    );
    let edges = &drawing.bridged.edges;
    let traffic_lines: Vec<TrafficLine<'_>> = edges
        .iter()
        .filter_map(|routed| painting.traffic_line(routed))
        .collect();
    let carded: Vec<(&str, Rect)> = drawing
        .drawing
        .cards
        .iter()
        .map(|node| (node.measured.node.id.as_str(), node.bounds))
        .collect();
    let traffic = paint_traffic(&traffic_lines, &carded, palette);
    let framed: Vec<(&str, Rect)> = drawing
        .drawing
        .containers
        .iter()
        .map(|node| (node.measured.node.id.as_str(), node.bounds))
        .collect();
    let canvas = canvas_for(
        page.drawing.drawing.width,
        page.drawing.drawing.height,
        extent_of(page.drawing, page.standings, unsettled),
        DIAGRAM_MARGIN,
    );
    let painted = painting.layers(&Stacked::of(drawing), &traffic);
    let (inked, labelled) = line_boxes(drawing);
    let mut node_entries = carded.clone();
    node_entries.extend(framed.iter().copied());
    let mut edge_entries = inked;
    edge_entries.extend(labelled);
    PaintedPage {
        width: canvas.width,
        height: canvas.height,
        body: shifted(&canvas, lines(painted)),
        atlas: Atlas {
            nodes: atlas_boxes(&node_entries, &canvas),
            edges: atlas_boxes(&edge_entries, &canvas),
            regions: atlas_boxes(&framed, &canvas),
        },
    }
}
