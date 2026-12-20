import { graphql } from "relay-runtime";

export const review = graphql`
  fragment Review_ticket on Ticket {
    review {
      pullRequest
      head
      decision
    }
  }
`;
