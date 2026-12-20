package soundnet;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Cheapest routes from one node to all others, found by checking every link again and again. */
final class BellmanFord {
    /** A link that works in both directions. */
    record Link(int a, int b, double cost) {}

    /** The best costs known after one round, and the neighbour each node would come from (-1 for none). */
    record Round(double[] cost, int[] from) {}

    private BellmanFord() {}

    /** Returns the table at the start and after every round, ending with a round in which nothing changed. */
    static List<Round> run(int nodes, List<Link> links, int source) {
        double[] cost = new double[nodes];
        int[] from = new int[nodes];
        Arrays.fill(cost, Double.POSITIVE_INFINITY);
        Arrays.fill(from, -1);
        cost[source] = 0;
        List<Round> rounds = new ArrayList<>();
        rounds.add(new Round(cost.clone(), from.clone()));

        boolean changed = true;
        for (int round = 1; changed; round++) {
            if (round > nodes) throw new IllegalArgumentException("A loop with a negative cost has no shortest route.");
            changed = false;
            double[] before = cost.clone();                     // neighbours only know last round's news
            for (Link link : links) {
                changed |= relax(before, cost, from, link.a(), link.b(), link.cost());
                changed |= relax(before, cost, from, link.b(), link.a(), link.cost());
            }
            rounds.add(new Round(cost.clone(), from.clone()));
        }
        return rounds;
    }

    /** Is it cheaper to reach {@code to} by going through {@code via}? */
    private static boolean relax(double[] before, double[] cost, int[] from, int via, int to, double link) {
        if (before[via] + link >= cost[to]) return false;
        cost[to] = before[via] + link;
        from[to] = via;
        return true;
    }
}
